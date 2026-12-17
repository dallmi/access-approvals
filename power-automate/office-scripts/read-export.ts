// VERSION 1 - Access Approvals: read export (Office Script)
// Reads one export of the CyberArk report or the entitlements log and says what is in it.
// It changes nothing in the workbook and returns counts only: no names, no addresses, no numbers of people.
// Rules for changes (learned in the real environment): read the workbook only in main, no try...catch
// outside main, no own function that takes a function. Excel rewrites such places before the run.

interface ExportReport {
  ok: boolean;
  kind: string;
  rows: number;
  kept: number;
  lines: string[];
}

type Cell = string | number | boolean;

function main(workbook: ExcelScript.Workbook): ExportReport {
  const range = workbook.getWorksheets()[0].getUsedRange(true);
  const cells: Cell[][] = range ? range.getValues() : [];
  return describe(cells, Math.floor(Date.now() / 86400000) + 25569);
}

/** today: the day as Excel counts it (days since 1899-12-30). */
function describe(cells: Cell[][], today: number): ExportReport {
  const report: ExportReport = { ok: false, kind: "unknown", rows: 0, kept: 0, lines: [] };
  let headerAt = -1;
  for (let i = 0; i < Math.min(cells.length, 15) && headerAt < 0; i++) {
    const names = cells[i].map((c) => text(c));
    if (names.indexOf("SAFE") >= 0 && names.indexOf("RotationTargetDate") >= 0) { headerAt = i; report.kind = "CyberArk"; }
    else if (names.indexOf("AccessRightName") >= 0 && names.indexOf("Email Address") >= 0) { headerAt = i; report.kind = "Entitlements"; }
  }
  const notes: string[] = [];
  const rows: Cell[][] = [];
  for (let i = 0; i < cells.length; i++) {
    if (i === headerAt) continue;
    const filled = cells[i].filter((c) => text(c) !== "");
    if (filled.length === 0) continue;
    if (filled.length === 1 && isNote(text(filled[0]))) notes.push(text(filled[0]));
    else if (i > headerAt) rows.push(cells[i]);
  }
  report.rows = rows.length;
  if (headerAt < 0) {
    report.lines.push("Not recognised: neither the CyberArk nor the entitlements columns were found.");
    return report;
  }
  const header = cells[headerAt].map((c) => text(c));
  report.lines.push("Data rows: " + rows.length);
  if (report.kind === "CyberArk") readVault(header, rows, today, report);
  else readEntitlements(header, rows, today, report);

  let incomplete = false;
  for (const note of notes) {
    report.lines.push("Note in the file: " + escapeHtml(note.split(/\r?\n/).join(" | ")));
    if (isOmission(note)) incomplete = true;
  }
  if (incomplete) report.lines.push("INCOMPLETE: the file says that rows were left out. Filter the report and export again.");
  report.ok = !incomplete && report.kept > 0;
  return report;
}

function readVault(header: string[], rows: Cell[][], today: number, report: ExportReport): void {
  const team = header.indexOf("Team"), safe = header.indexOf("SAFE");
  const deleted = header.indexOf("Deleted"), due = header.indexOf("RotationTargetDate");
  if (team < 0 || deleted < 0) {
    report.lines.push("Missing column: " + (team < 0 ? "Team" : "Deleted"));
    return;
  }
  const keys: string[] = [];
  let soon = 0, overdue = 0, noDate = 0;
  for (const row of rows) {
    if (text(row[team]).toLowerCase() !== "social media" || isTrue(row[deleted])) continue;
    report.kept++;
    const key = safeKey(text(row[safe]));
    if (keys.indexOf(key) < 0) keys.push(key);
    const day = row[due];
    if (typeof day !== "number") noDate++;
    else if (Math.floor(day) < today) overdue++;
    else if (Math.floor(day) <= today + 30) soon++;
  }
  report.lines.push("Social media accounts, not deleted: " + report.kept);
  report.lines.push("Different safes: " + keys.length + " (" + keys.filter((k) => /^\d+$/.test(k)).length + " with a number, the rest with a name)");
  report.lines.push("Due within 30 days: " + soon);
  report.lines.push("Overdue: " + overdue);
  if (noDate) report.lines.push("Without a readable due date: " + noDate);
}

function readEntitlements(header: string[], rows: Cell[][], today: number, report: ExportReport): void {
  const right = header.indexOf("AccessRightName"), mail = header.indexOf("Email Address");
  const status = header.indexOf("Status"), until = header.indexOf("VALIDTO");
  if (status < 0) {
    report.lines.push("Missing column: Status");
    return;
  }
  const keys: string[] = [];
  let admin = 0, ended = 0, noMail = 0;
  for (const row of rows) {
    const name = text(row[right]);
    if (!/_PWADM$/i.test(name)) continue;
    admin++;
    if (text(row[status]).toLowerCase() !== "active") continue;
    const end: Cell = until < 0 ? "" : row[until];
    if (typeof end === "number" && Math.floor(end) < today) { ended++; continue; }
    if (text(row[mail]).indexOf("@") < 1) { noMail++; continue; }
    report.kept++;
    const key = name.replace(/_PWADM$/i, "");
    if (keys.indexOf(key) < 0) keys.push(key);
  }
  report.lines.push("Rows with _PWADM: " + admin);
  report.lines.push("Of these usable (active, not expired, with e-mail): " + report.kept);
  report.lines.push("Different entitlements with at least one recipient: " + keys.length);
  if (ended) report.lines.push("Active but past their end date: " + ended);
  if (noMail) report.lines.push("Active but without an e-mail address: " + noMail);
}

/** SM-<key>-<suffix> -> <key>; the key may hold dashes itself. */
function safeKey(safe: string): string {
  return safe.replace(/^SM-/i, "").replace(/-[^-]*$/, "");
}

function text(cell: Cell): string {
  return cell === null || cell === undefined ? "" : String(cell).trim();
}

function isTrue(cell: Cell): boolean {
  return cell === true || ["true", "wahr", "yes", "ja", "1"].indexOf(text(cell).toLowerCase()) >= 0;
}

function isNote(value: string): boolean {
  return /^(applied filters|angewendete filter|angewandte filter)\b/i.test(value) || isOmission(value);
}

function isOmission(value: string): boolean {
  return /omitted|truncated|exceed|ausgelassen|weggelassen|abgeschnitten|überschritten|überschreitet/i.test(value);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
