/**
 * Access Approvals – import normalizer (Office Script, Excel on the web)
 * ----------------------------------------------------------------------
 * Called by the import flow ("Run script from SharePoint library").
 *
 * Input
 *   - XLSX export: run the script ON the dropped workbook, leave fileText empty.
 *     The first worksheet's used range is converted into an Excel table (if the
 *     sheet has no table yet) and read from there.
 *   - CSV or JSON export: run the script on the helper workbook AA_Imports/_parser.xlsx
 *     and pass the file text in fileText (the flow decodes it with base64ToString()).
 *     CSV: delimiter (comma, semicolon, tab) is detected from the header line;
 *     quoted fields with delimiters/line breaks are handled. The file must be UTF-8.
 *     JSON: an array of flat objects, or an object whose first array property holds
 *     them (e.g. {"items": [...]}). Nested values are kept as JSON text.
 *   - kind: rotation | request | access (the flow takes it from the folder name).
 *   - settingsJson: JSON array [{ "key": "...", "value": "..." }] = all AA_Settings rows.
 *     Uses source.<kind> (mapping, sourceId, sourceName, dateOrder, statusMap),
 *     defaultRotationDays and platformRotationDays.
 *   - aliasesJson: JSON array [{ "alias": "...", "canonical": "..." }] = AA_Aliases rows.
 *
 * Output (ImportResult)
 *   recordsJson is a JSON array of normalized records using the field names of
 *   docs/data-model.md plus ItemKey and Title. Dates are "yyyy-mm-dd" or null.
 *   For kind=request, status is normalized to pending/approved/rejected/done/other.
 *
 * The script never reads or writes anything outside the workbook it runs on and
 * makes no network calls. It must not be used for files that contain secrets.
 */

interface ImportResult {
  ok: boolean;
  message: string;
  kind: string;
  sourceId: string;
  sourceName: string;
  headers: string[];
  missingColumns: string[];
  rowCount: number;
  recordCount: number;
  skippedCount: number;
  recordsJson: string;
}

interface SourceConfig {
  sourceId: string;
  sourceName: string;
  dateOrder: string;
  mapping: { [field: string]: string };
  statusMap: { [raw: string]: string };
}

type OutRecord = { [field: string]: string | null };
type WorkRecord = { [field: string]: string };

const FIELDS: { [kind: string]: string[] } = {
  rotation: ["account", "platform", "spokesperson", "owner", "lastRotated", "nextDue", "status", "sourceRef"],
  request: ["requestId", "account", "platform", "requestType", "requestedFor", "requestedBy", "requestedAt", "status", "approver", "dueBy"],
  access: ["person", "account", "platform", "accessRole", "grantedAt", "expiresAt", "grantedBy"],
};
const DATE_FIELDS = ["lastRotated", "nextDue", "requestedAt", "dueBy", "grantedAt", "expiresAt"];
const REQUIRED: { [kind: string]: string[] } = {
  rotation: ["account"],
  request: ["account", "status"],
  access: ["person", "account"],
};
// Default rules from docs/data-model.md: whole words, case-insensitive, checked top to bottom
// ("Awaiting approval" is pending; "incomplete" is not done). Same rules as the HTML tool.
const STATUS_RULES: [string, RegExp][] = [
  ["pending", /\b(pending|awaiting|waiting|wartet|in (progress|review|bearbeitung|prüfung)|open|offen|requested|submitted|new|neu|draft|on hold)\b/],
  ["rejected", /\b(reject(ed)?|denied|declined|abgelehnt|refused)\b/],
  ["done", /\b(done|completed?|closed|erledigt|resolved|fulfill?ed|cancell?ed|storniert|abgeschlossen|revoked)\b/],
  ["approved", /\b(approved|genehmigt|granted|accepted|freigegeben|bewilligt)\b/],
];

function main(
  workbook: ExcelScript.Workbook,
  kind: "rotation" | "request" | "access",
  settingsJson: string = "[]",
  aliasesJson: string = "[]",
  fileText: string = ""
): ImportResult {
  const result: ImportResult = {
    ok: false, message: "", kind: kind, sourceId: kind, sourceName: kind,
    headers: [], missingColumns: [], rowCount: 0, recordCount: 0, skippedCount: 0, recordsJson: "[]",
  };
  const warnings: string[] = [];

  // ---- configuration -------------------------------------------------------
  const settings: { [key: string]: string } = {};
  for (const kv of safeParseArray(settingsJson)) {
    const k = String(kv["key"] ?? "").trim();
    if (k) settings[k] = String(kv["value"] ?? "");
  }
  const source = readSourceConfig(settings["source." + kind], kind);
  result.sourceId = source.sourceId;
  result.sourceName = source.sourceName;
  const defaultDays = toInt(settings["defaultRotationDays"], 90);
  const platformDays = lowerKeys(safeParseObject(settings["platformRotationDays"]));
  const aliasMap: { [alias: string]: string } = {};
  for (const a of safeParseArray(aliasesJson)) {
    const alias = normAccount(String(a["alias"] ?? ""));
    const canonical = String(a["canonical"] ?? "").trim();
    if (alias && canonical) aliasMap[alias] = canonical;
  }

  // ---- read raw table --------------------------------------------------------
  let matrix: string[][] = [];
  const text = fileText.replace(/^\uFEFF/, "").trim();
  try {
    matrix = text === "" ? readFirstSheet(workbook)
      : (text.charAt(0) === "[" || text.charAt(0) === "{") ? parseJsonRows(text) : parseCsv(text);
  } catch (e) {
    result.message = "The file could not be read: " + String(e);
    return result;
  }
  if (matrix.length < 1) {
    result.message = "The file is empty (no header row found).";
    return result;
  }
  const headers = matrix[0].map((h) => cleanHeader(h));
  result.headers = headers;
  const headerIndex: { [lower: string]: number } = {};
  headers.forEach((h, i) => { if (h && headerIndex[h.toLowerCase()] === undefined) headerIndex[h.toLowerCase()] = i; });

  // ---- check mapping against the header row ----------------------------------
  const columnOf: { [field: string]: number } = {};
  for (const field of FIELDS[kind]) {
    const col = cleanHeader(source.mapping[field] ?? "");
    if (!col) continue; // field not mapped for this source
    const idx = headerIndex[col.toLowerCase()];
    if (idx === undefined) result.missingColumns.push(field + ' -> "' + col + '"');
    else columnOf[field] = idx;
  }
  const missingRequired = REQUIRED[kind].filter((f) => columnOf[f] === undefined);
  if (kind === "rotation" && columnOf["lastRotated"] === undefined && columnOf["nextDue"] === undefined) {
    missingRequired.push("lastRotated or nextDue");
  }
  if (missingRequired.length > 0) {
    result.message = "Required column(s) not found: " + missingRequired.join(", ") +
      ". Headers in file: " + headers.join(" | ") + ". Fix the mapping in AA_Settings (source." + kind + ").";
    return result;
  }

  // ---- normalize rows ---------------------------------------------------------
  const byKey: { [key: string]: WorkRecord } = {};
  const order: string[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const raw = matrix[r];
    if (raw.every((c) => String(c).trim() === "")) continue; // blank line
    result.rowCount++;
    const rec: WorkRecord = {};
    for (const field of FIELDS[kind]) {
      const idx = columnOf[field];
      let v = idx === undefined ? "" : String(raw[idx] ?? "").trim();
      if (v && DATE_FIELDS.indexOf(field) !== -1) {
        const iso = toIsoDate(v, source.dateOrder);
        if (!iso && warnings.length < 5) warnings.push("row " + (r + 1) + " " + field + ' "' + v + '" is not a date');
        v = iso;
      }
      rec[field] = v;
    }
    if (REQUIRED[kind].some((f) => rec[f] === "")) { result.skippedCount++; continue; }

    if (kind === "rotation" && !rec["nextDue"] && rec["lastRotated"]) {
      const days = platformDays[rec["platform"].toLowerCase()] !== undefined
        ? toInt(String(platformDays[rec["platform"].toLowerCase()]), defaultDays) : defaultDays;
      rec["nextDue"] = addDaysIso(rec["lastRotated"], days);
    }
    if (kind === "request") rec["status"] = normalizeStatus(rec["status"], source.statusMap);

    const accKey = accountKey(rec["account"], rec["platform"], aliasMap);
    let key = "";
    if (kind === "rotation") {
      key = "rot:" + source.sourceId + ":" + accKey;
      rec["Title"] = rec["account"];
    } else if (kind === "request") {
      key = rec["requestId"]
        ? "req:" + source.sourceId + ":" + rec["requestId"]
        : "req:" + source.sourceId + ":" + [accKey, rec["requestType"].toLowerCase(), rec["requestedFor"].toLowerCase(), rec["requestedAt"]].join("|");
      rec["Title"] = rec["requestId"] || rec["account"];
    } else {
      key = "acc:" + source.sourceId + ":" + [rec["person"].toLowerCase(), accKey, rec["accessRole"].toLowerCase()].join("|");
      rec["Title"] = rec["person"];
    }
    if (key.length > 255) {
      if (warnings.length < 5) warnings.push("row " + (r + 1) + " key longer than 255 characters was shortened");
      key = key.substring(0, 255);
    }
    rec["ItemKey"] = key;
    if (byKey[key]) result.skippedCount++; // duplicate in the same file: the last row wins
    else order.push(key);
    byKey[key] = rec;
  }

  const records: OutRecord[] = order.map((k) => {
    const out: OutRecord = {};
    Object.keys(byKey[k]).forEach((f) => {
      const v = byKey[k][f];
      out[f] = DATE_FIELDS.indexOf(f) !== -1 && v === "" ? null : v; // empty dates -> null for SharePoint
    });
    return out;
  });
  result.recordCount = records.length;
  result.recordsJson = JSON.stringify(records);
  result.ok = true;
  result.message = records.length + " record(s) from " + result.rowCount + " row(s)" +
    (result.skippedCount ? ", " + result.skippedCount + " skipped (missing required value or duplicate key)" : "") +
    (result.missingColumns.length ? ". Optional column(s) not found: " + result.missingColumns.join(", ") : "") +
    (warnings.length ? ". Warnings: " + warnings.join("; ") : "") + ".";
  return result;
}

// ============================================================================ reading

function readFirstSheet(workbook: ExcelScript.Workbook): string[][] {
  const sheet = workbook.getWorksheets()[0];
  if (!sheet) return [];
  let range: ExcelScript.Range | undefined;
  const tables = sheet.getTables();
  if (tables.length > 0) {
    range = tables[0].getRange();
  } else {
    const used = sheet.getUsedRange(true);
    if (!used) return [];
    try {
      range = sheet.addTable(used, true).getRange(); // header row = first row of the used range
    } catch (e) {
      range = used; // e.g. protected sheet: read the plain range instead
    }
  }
  const values = range.getValues();
  const formats = range.getNumberFormats();
  return values.map((row, r) => row.map((v, c) => cellToString(v, String(formats[r][c] ?? ""))));
}

function cellToString(v: string | number | boolean, format: string): string {
  if (typeof v === "number") {
    if (looksLikeDateFormat(format) && v > 0 && v < 2958466) return serialToIso(v);
    return String(v);
  }
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v ?? "");
}

function looksLikeDateFormat(format: string): boolean {
  const f = format.replace(/\[[^\]]*\]/g, "").replace(/"[^"]*"/g, "");
  return /[dy]/i.test(f);
}

function serialToIso(serial: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000;
  return new Date(ms).toISOString().substring(0, 10);
}

/** RFC 4180-style CSV parser with delimiter detection (comma, semicolon or tab). */
function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/)[0] ?? "";
  const delimiter = detectDelimiter(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

/** JSON export: array of objects (or first array property of an object) -> header row + rows. */
function parseJsonRows(text: string): string[][] {
  let data: unknown = JSON.parse(text);
  if (!Array.isArray(data) && data !== null && typeof data === "object") {
    const firstArray = Object.keys(data as { [k: string]: unknown })
      .map((k) => (data as { [k: string]: unknown })[k])
      .filter((v) => Array.isArray(v))[0];
    data = firstArray ?? [];
  }
  const rows = (Array.isArray(data) ? data : []) as unknown[];
  const headers: string[] = [];
  rows.forEach((r) => {
    if (r !== null && typeof r === "object") {
      Object.keys(r as { [k: string]: unknown }).forEach((k) => { if (headers.indexOf(k) === -1) headers.push(k); });
    }
  });
  const body = rows.map((r) => headers.map((h) => {
    const v = r !== null && typeof r === "object" ? (r as { [k: string]: unknown })[h] : undefined;
    if (v === null || v === undefined) return "";
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  }));
  return [headers].concat(body);
}

function detectDelimiter(line: string): string {
  const counts: { [d: string]: number } = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && counts[ch] !== undefined) counts[ch]++;
  }
  let best = ",";
  for (const d of [";", "\t"]) if (counts[d] > counts[best]) best = d;
  return best;
}

// ============================================================================ normalizing

function cleanHeader(h: string): string {
  return String(h ?? "").replace(/^﻿/, "").replace(/\s+/g, " ").trim();
}

/** Returns "yyyy-mm-dd" or "" if the value is not a recognizable date. */
function toIsoDate(value: string, dateOrder: string): string {
  const v = value.trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{4})[./](\d{1,2})[./](\d{1,2})$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = v.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:[ T].*)?$/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return dateOrder.toUpperCase() === "MDY" ? ymd(year, +m[1], +m[2]) : ymd(year, +m[2], +m[1]);
  }
  if (/^\d{5}(\.\d+)?$/.test(v)) { // Excel serial that arrived as text
    const n = parseFloat(v);
    if (n > 20000 && n < 80000) return serialToIso(n);
  }
  return "";
}

function ymd(y: number, mo: number, d: number): string {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return ""; // e.g. 31.02.
  return dt.toISOString().substring(0, 10);
}

function addDaysIso(iso: string, days: number): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + days * 86400000).toISOString().substring(0, 10);
}

function normalizeStatus(raw: string, statusMap: { [raw: string]: string }): string {
  const v = raw.trim().toLowerCase();
  for (const k of Object.keys(statusMap)) {
    if (k.trim().toLowerCase() === v) return String(statusMap[k]);
  }
  for (const [normalized, re] of STATUS_RULES) {
    if (re.test(v)) return normalized;
  }
  return "other";
}

function normAccount(a: string): string {
  return a.trim().toLowerCase().replace(/^@/, "");
}

/** accountKey = canonical account (after aliases), lowercased, leading @ removed, + "|" + lowercased platform. */
function accountKey(account: string, platform: string, aliasMap: { [alias: string]: string }): string {
  const canonical = aliasMap[normAccount(account)] ?? account;
  return normAccount(canonical) + "|" + platform.trim().toLowerCase();
}

// ============================================================================ utilities

function readSourceConfig(json: string | undefined, kind: string): SourceConfig {
  const identity: { [field: string]: string } = {};
  FIELDS[kind].forEach((f) => { identity[f] = f; });
  const fallback: SourceConfig = { sourceId: kind, sourceName: kind, dateOrder: "DMY", mapping: identity, statusMap: {} };
  const o = safeParseObject(json);
  return {
    sourceId: String(o["sourceId"] ?? fallback.sourceId).trim() || kind,
    sourceName: String(o["sourceName"] ?? fallback.sourceName),
    dateOrder: String(o["dateOrder"] ?? "DMY"),
    mapping: (o["mapping"] as { [field: string]: string }) ?? identity,
    statusMap: (o["statusMap"] as { [raw: string]: string }) ?? {},
  };
}

function safeParseArray(json: string): { [k: string]: unknown }[] {
  try {
    const v: unknown = JSON.parse(json || "[]");
    return Array.isArray(v) ? (v as { [k: string]: unknown }[]) : [];
  } catch (e) {
    return [];
  }
}

function safeParseObject(json: string | undefined): { [k: string]: unknown } {
  try {
    const v: unknown = JSON.parse(json || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as { [k: string]: unknown }) : {};
  } catch (e) {
    return {};
  }
}

function lowerKeys(o: { [k: string]: unknown }): { [k: string]: unknown } {
  const out: { [k: string]: unknown } = {};
  Object.keys(o).forEach((k) => { out[k.toLowerCase()] = o[k]; });
  return out;
}

function toInt(v: string | undefined, fallback: number): number {
  const n = parseInt(String(v ?? ""), 10);
  return isNaN(n) ? fallback : n;
}
