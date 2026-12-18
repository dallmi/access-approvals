// VERSION 2 - Access Approvals: read export (Office Script)
// mode "check":   says what is in this workbook, counts only (test flow).
// mode "extract": the accounts (CyberArk) or the Access Admins (entitlements log) in this workbook.
// mode "plan":    from the extracts of the newest files and the send log: which reminder mails go out now.
// The script changes nothing in the workbook and sends nothing; the flow does the sending.
// Rules for changes (learned in the real environment): read the workbook only in main, no try...catch
// outside main, no own function that takes a function. Excel rewrites such places before the run.

type Cell = string | number | boolean;

interface Account { key: string; safe: string; join: string; account: string; platform: string; due: string; }
interface Holder { join: string; name: string; email: string; }
interface ExportData { exportDay: string; accounts: Account[]; holders: Holder[]; }

interface LogAccount { key: string; due: string; }
interface LogEntry { to: string; cc: string; accounts: LogAccount[]; }
interface MailLog { kind: string; entries: LogEntry[]; }
interface Mail { to: string; cc: string; subject: string; html: string; log: MailLog; }

interface ScriptResult {
  ok: boolean;
  kind: string;
  rows: number;
  kept: number;
  lines: string[];
  data: string;
  mails: Mail[];
}

/** One file of the exports folder as the flow hands it over; report is missing when it could not be read. */
interface FileReport { file: string; created: string; report?: ScriptResult; }
interface Settings { mode: string; leadDays: number; repeatDays: number; maxAgeDays: number; team: string; testTo: string; }
interface Due { account: Account; daysLeft: number; }
interface Group { email: string; name: string; items: Due[]; }
interface SentRun { at: string; kind: string; entries: LogEntry[]; }

const EXCEL_EPOCH = 25569; // 1970-01-01 as Excel counts days
const TEST_SAMPLES = 5;

function main(
  workbook: ExcelScript.Workbook,
  mode: string = "check",
  today: string = "-",
  reports: string = "-",
  log: string = "-",
  settings: string = "-"
): ScriptResult {
  if (mode === "plan") {
    return plan(today, JSON.parse(reports) as FileReport[], JSON.parse(log) as SentRun[], JSON.parse(settings) as Settings);
  }
  const range = workbook.getWorksheets()[0].getUsedRange(true);
  const cells: Cell[][] = range ? range.getValues() : [];
  const day = /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : new Date().toISOString().substring(0, 10);
  const result = readExport(cells, day);
  if (mode !== "extract") result.data = "";
  return result;
}

function emptyResult(kind: string): ScriptResult {
  return { ok: false, kind: kind, rows: 0, kept: 0, lines: [], data: "", mails: [] };
}

// ------------------------------------------------------------------ reading one export
function readExport(cells: Cell[][], today: string): ScriptResult {
  const result = emptyResult("unknown");
  let headerAt = -1;
  for (let i = 0; i < Math.min(cells.length, 15) && headerAt < 0; i++) {
    const names = cells[i].map((c) => text(c));
    if (names.indexOf("SAFE") >= 0 && names.indexOf("RotationTargetDate") >= 0) { headerAt = i; result.kind = "CyberArk"; }
    else if (names.indexOf("AccessRightName") >= 0 && names.indexOf("Email Address") >= 0) { headerAt = i; result.kind = "Entitlements"; }
  }
  const notes: string[] = [];
  const rows: Cell[][] = [];
  for (let i = 0; i < cells.length; i++) {
    if (i === headerAt) continue;
    const filled = cells[i].filter((c) => text(c) !== "");
    if (filled.length === 0) continue;
    // Power BI adds rows with one filled cell: "Total", the filters, and that rows were left out
    if (filled.length === 1 && isNote(text(filled[0]))) notes.push(text(filled[0]));
    else if (i > headerAt) rows.push(cells[i]);
  }
  result.rows = rows.length;
  if (headerAt < 0) {
    result.lines.push("Not recognised: neither the CyberArk nor the entitlements columns were found.");
    return result;
  }
  const header = cells[headerAt].map((c) => text(c));
  result.lines.push("Data rows: " + rows.length);
  if (result.kind === "CyberArk") readVault(header, rows, today, result);
  else readEntitlements(header, rows, today, result);

  let incomplete = false;
  for (const note of notes) {
    if (note.toLowerCase() === "total") continue;
    result.lines.push("Note in the file: " + escapeHtml(note.split(/\r?\n/).join(" | ")));
    if (isOmission(note)) incomplete = true;
  }
  if (incomplete) result.lines.push("INCOMPLETE: the file says that rows were left out. Filter the report and export again.");
  result.ok = !incomplete && result.kept > 0;
  return result;
}

function readVault(header: string[], rows: Cell[][], today: string, result: ScriptResult): void {
  const at = (name: string): number => header.indexOf(name);
  const team = at("Team"), safe = at("SAFE"), deleted = at("Deleted"), due = at("RotationTargetDate");
  const name = at("NAME (Click to open in CyberArk)"), user = at("USERNAME"), address = at("ADDRESS"), left = at("DaysUntilRotationDue");
  const missing = ["Team", "Deleted", "USERNAME"].filter((n) => header.indexOf(n) < 0);
  if (missing.length) {
    result.lines.push("Missing column: " + missing.join(", "));
    return;
  }
  const extract: ExportData = { exportDay: "", accounts: [], holders: [] };
  const joins: string[] = [];
  let soon = 0, overdue = 0, noDate = 0;
  for (const row of rows) {
    if (text(row[team]).toLowerCase() !== "social media" || isTrue(row[deleted])) continue;
    const day = isoDay(row[due]);
    const account: Account = {
      key: text(row[safe]) + "/" + (name < 0 ? text(row[user]) : text(row[name])),
      safe: text(row[safe]), join: safeKey(text(row[safe])), account: text(row[user]),
      platform: address < 0 ? "" : text(row[address]), due: day
    };
    extract.accounts.push(account);
    if (joins.indexOf(account.join) < 0) joins.push(account.join);
    if (day === "") { noDate++; continue; }
    const days = daysBetween(today, day);
    if (days < 0) overdue++;
    else if (days <= 30) soon++;
    // the report writes due date and days left, so their difference is the day of the export
    const daysLeft = left < 0 ? "" : row[left];
    if (extract.exportDay === "" && typeof daysLeft === "number") extract.exportDay = addDays(day, -Math.round(daysLeft));
  }
  result.kept = extract.accounts.length;
  result.data = JSON.stringify(extract);
  result.lines.push("Social media accounts, not deleted: " + result.kept);
  result.lines.push("Different safes: " + joins.length + " (" + joins.filter((k) => /^\d+$/.test(k)).length + " with a number, the rest with a name)");
  result.lines.push("Due within 30 days: " + soon);
  result.lines.push("Overdue: " + overdue);
  if (noDate) result.lines.push("Without a readable due date: " + noDate);
}

function readEntitlements(header: string[], rows: Cell[][], today: string, result: ScriptResult): void {
  const right = header.indexOf("AccessRightName"), mail = header.indexOf("Email Address"), status = header.indexOf("Status");
  const from = header.indexOf("VALIDFROM"), until = header.indexOf("VALIDTO"), updated = header.indexOf("UpdateDate");
  const gpn = header.indexOf("Identity GPN"), first = header.indexOf("First Name");
  const missing = ["Status", "UpdateDate", "VALIDTO"].filter((n) => header.indexOf(n) < 0);
  if (missing.length) {
    result.lines.push("Missing column: " + missing.join(", "));
    return;
  }
  // The log can hold several rows per person and entitlement: only the newest one says what is true now.
  const newest = new Map<string, Cell[]>();
  let admin = 0;
  for (const row of rows) {
    if (!/_PWADM$/i.test(text(row[right]))) continue;
    admin++;
    const person = gpn >= 0 && text(row[gpn]) !== "" ? text(row[gpn]) : text(row[mail]).toLowerCase();
    const key = text(row[right]).toUpperCase() + "|" + person;
    const known = newest.get(key);
    if (known === undefined || moment(row[updated]) >= moment(known[updated])) newest.set(key, row);
  }
  const extract: ExportData = { exportDay: "", accounts: [], holders: [] };
  const joins: string[] = [];
  let ended = 0, noMail = 0;
  for (const row of Array.from(newest.values())) {
    if (text(row[status]).toLowerCase() !== "active") continue;
    const start = from < 0 ? "" : isoDay(row[from]), end = isoDay(row[until]);
    if ((end !== "" && end < today) || (start !== "" && start > today)) { ended++; continue; }
    if (!/^[^@\s;,]+@[^@\s;,]+$/.test(text(row[mail]))) { noMail++; continue; }
    const join = text(row[right]).replace(/_PWADM$/i, "").toUpperCase();
    extract.holders.push({ join: join, name: first < 0 ? "" : text(row[first]), email: text(row[mail]).toLowerCase() });
    if (joins.indexOf(join) < 0) joins.push(join);
  }
  result.kept = extract.holders.length;
  result.data = JSON.stringify(extract);
  result.lines.push("Rows with _PWADM: " + admin);
  result.lines.push("Access Admins now (newest row active and valid, with e-mail): " + result.kept);
  result.lines.push("Different entitlements with at least one recipient: " + joins.length);
  if (ended) result.lines.push("Active but outside their validity: " + ended);
  if (noMail) result.lines.push("Active but without an e-mail address: " + noMail);
}

// ------------------------------------------------------------------ which mails go out now
function plan(today: string, files: FileReport[], sent: SentRun[], settings: Settings): ScriptResult {
  const result = emptyResult("plan");
  const test = settings.mode !== "live";
  const ordered = files.slice().sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
  const vault = ordered.filter((f) => f.report && f.report.kind === "CyberArk")[0];
  const rights = ordered.filter((f) => f.report && f.report.kind === "Entitlements")[0];

  const hold: string[] = [];
  if (!vault) hold.push("No CyberArk export was found among the newest files.");
  if (!rights) hold.push("No entitlements export was found among the newest files.");
  for (const file of ordered) {
    const newer = (!vault || file.created > vault.created) || (!rights || file.created > rights.created);
    if (!file.report && newer) hold.push("A new file could not be read (is it still open in Excel?): " + file.file);
  }
  for (const file of [vault, rights]) {
    if (!file || !file.report) continue;
    if (!file.report.ok) hold.push("The newest " + file.report.kind + " export cannot be used: " + file.file + ". " + file.report.lines.filter((l) => /^(INCOMPLETE|Missing)/.test(l)).join(" "));
    const uploaded = file.created.substring(0, 10);
    const written = file.report.data === "" ? "" : (JSON.parse(file.report.data) as ExportData).exportDay;
    const day = written !== "" && written < uploaded ? written : uploaded;
    const age = daysBetween(day, today);
    if (age > settings.maxAgeDays) hold.push("The newest " + file.report.kind + " export is " + age + " days old: " + file.file + ".");
  }
  if (hold.length) return held(hold, test, settings, result);

  const accounts = (JSON.parse((vault.report as ScriptResult).data) as ExportData).accounts;
  const holders = (JSON.parse((rights.report as ScriptResult).data) as ExportData).holders;
  const byJoin = new Map<string, Holder[]>();
  for (const holder of holders) {
    const list = byJoin.get(holder.join) || [];
    if (!list.some((h) => h.email === holder.email)) list.push(holder);
    byJoin.set(holder.join, list);
  }
  const withAdmin = accounts.filter((a) => byJoin.has(a.join.toUpperCase())).length;
  if (withAdmin * 2 < accounts.length) {
    return held(["Only " + withAdmin + " of " + accounts.length + " accounts have an Access Admin in the entitlements export. Please check its filter."], test, settings, result);
  }

  const lastSent = new Map<string, string>();
  for (const run of sent) {
    for (const entry of run.entries) {
      for (const a of entry.accounts) {
        const key = entry.to + "|" + a.key + "|" + a.due, day = run.at.substring(0, 10);
        if ((lastSent.get(key) || "") < day) lastSent.set(key, day);
      }
    }
  }

  const groups = new Map<string, Group>();
  const orphans: Group = { email: settings.team, name: "", items: [] };
  let inWindow = 0, waiting = 0;
  for (const account of accounts) {
    const daysLeft = account.due === "" ? 0 : daysBetween(today, account.due);
    if (account.due !== "" && daysLeft > settings.leadDays) continue;
    inWindow++;
    const admins = byJoin.get(account.join.toUpperCase()) || [];
    // no Access Admin, or no due date to remind of: the team has to look at it
    const forTeam = admins.length === 0 || account.due === "";
    const people: Holder[] = forTeam ? [{ join: "", name: "", email: settings.team }] : admins;
    for (const person of people) {
      const last = lastSent.get(person.email + "|" + account.key + "|" + account.due);
      if (last !== undefined && daysBetween(last, today) < settings.repeatDays) { waiting++; continue; }
      const group = forTeam ? orphans : groups.get(person.email) || { email: person.email, name: person.name, items: [] };
      group.items.push({ account: account, daysLeft: daysLeft });
      if (!forTeam) groups.set(person.email, group);
    }
  }
  const list = Array.from(groups.values()).sort((a, b) => (a.email < b.email ? -1 : 1));
  for (const group of list.concat([orphans])) {
    group.items.sort((a, b) => a.daysLeft - b.daysLeft || (a.account.key < b.account.key ? -1 : 1));
  }
  const mails = list.map((g) => personMail(g, test, settings));
  if (orphans.items.length) mails.push(teamMail(orphans, test, settings));

  result.ok = true;
  result.rows = accounts.length;
  result.kept = mails.length;
  result.lines.push("Accounts: " + accounts.length + ", with an Access Admin: " + withAdmin);
  result.lines.push("Due within " + settings.leadDays + " days or overdue: " + inWindow);
  result.lines.push("Mails now: " + mails.length);
  if (waiting) result.lines.push("Already reminded in the last " + settings.repeatDays + " days (person and account): " + waiting);
  result.mails = test ? testMails(mails, list, orphans, [vault.file, rights.file], settings, result.lines) : mails;
  return result;
}

/** Nothing may go out on data that cannot be trusted: one mail to the team says why. */
function held(reasons: string[], test: boolean, settings: Settings, result: ScriptResult): ScriptResult {
  result.lines = reasons.map((r) => "ON HOLD: " + r);
  result.mails = [{
    to: test ? settings.testTo : settings.team, cc: "",
    subject: (test ? "[TEST] " : "") + "Password reminders on hold: export missing or not usable",
    html: (test ? wouldGo(settings.team, "") : "") + "<p>No password reminders were sent, because the exports cannot be used:</p><ul>" +
      reasons.map((r) => "<li>" + escapeHtml(r) + "</li>").join("") + "</ul><p>Please upload a new export to the exports folder. The reminders then go out by themselves.</p>",
    log: { kind: "held", entries: [] }
  }];
  result.kept = 1;
  return result;
}

function personMail(group: Group, test: boolean, settings: Settings): Mail {
  const cc = settings.team === group.email ? "" : settings.team;
  const late = group.items.filter((i) => i.daysLeft < 0).length;
  return {
    to: test ? settings.testTo : group.email, cc: test ? "" : cc,
    subject: (test ? "[TEST] " : "") + (late ? "Overdue: change the password of " : "Please change the password of ") + count(group.items.length, "social media account"),
    html: (test ? wouldGo(group.email, cc) : "") + "<p>Hello" + (group.name === "" ? "" : " " + escapeHtml(group.name)) + ",</p>" +
      "<p>You are an Access Admin of the social media account" + (group.items.length === 1 ? "" : "s") + " below. The password has to be changed every 180 days. " +
      "Please change it in CyberArk by the due date.</p>" + table(group.items) +
      "<p>If another Access Admin has already changed it, you do not need to do anything. The reminder is repeated about once a week until the change shows in the CyberArk export.</p>" +
      "<p>Questions: " + escapeHtml(settings.team) + "</p>",
    log: { kind: "reminder", entries: [logEntry(group, cc)] }
  };
}

function teamMail(group: Group, test: boolean, settings: Settings): Mail {
  return {
    to: test ? settings.testTo : settings.team, cc: "",
    subject: (test ? "[TEST] " : "") + "No Access Admin or no due date: " + count(group.items.length, "social media account"),
    html: (test ? wouldGo(settings.team, "") : "") + "<p>Nobody could be reminded about these accounts, because no Access Admin was found in the entitlements export or the due date is missing. Please follow up.</p>" + table(group.items),
    log: { kind: "team", entries: [logEntry(group, "")] }
  };
}

/** Test: one overview of everything that would go out, and the first few mails as they would look. */
function testMails(mails: Mail[], groups: Group[], orphans: Group, files: string[], settings: Settings, lines: string[]): Mail[] {
  const all = orphans.items.length ? groups.concat([orphans]) : groups;
  const entries: LogEntry[] = [];
  for (const mail of mails) for (const entry of mail.log.entries) entries.push(entry);
  const rows = all.map((g) => "<tr>" + cell(g.email + (g === orphans ? " (team)" : "")) +
    cell(g.items.map((i) => i.account.account + " (" + dueText(i) + ")").join("; ")) + "</tr>").join("");
  const overview: Mail = {
    to: settings.testTo, cc: "",
    subject: "[TEST] Password reminders: " + mails.length + " would go out now",
    html: "<p><b>Test: nobody else got a mail.</b> The test looks " + settings.leadDays + " days ahead.</p>" +
      "<p>Read: " + files.map((f) => escapeHtml(f)).join(", ") + "</p><p>" + lines.map((l) => escapeHtml(l)).join("<br>") + "</p>" +
      (rows === "" ? "" : TABLE + "<tr>" + head("Would go to") + head("Accounts") + "</tr>" + rows + "</table>") +
      (mails.length ? "<p>The next " + Math.min(mails.length, TEST_SAMPLES) + " mails show what the recipients would see.</p>" : ""),
    log: { kind: "test", entries: entries }
  };
  const samples = mails.slice(0, TEST_SAMPLES).map((m): Mail => ({ to: m.to, cc: m.cc, subject: m.subject, html: m.html, log: { kind: "sample", entries: [] } }));
  return [overview].concat(samples);
}

function logEntry(group: Group, cc: string): LogEntry {
  return { to: group.email, cc: cc, accounts: group.items.map((i) => ({ key: i.account.key, due: i.account.due })) };
}

// ------------------------------------------------------------------ mail pieces
const TABLE = "<table style=\"border-collapse:collapse;border-top:1px solid #000;border-bottom:1px solid #000\">";

function head(value: string): string {
  return "<th style=\"text-align:left;vertical-align:bottom;padding:4px 16px 4px 0;border-bottom:1px solid #000\">" + value + "</th>";
}

function cell(value: string): string {
  return "<td style=\"padding:4px 16px 4px 0;border-top:1px solid #ECEBE4;vertical-align:top\">" + escapeHtml(value) + "</td>";
}

function table(items: Due[]): string {
  return TABLE + "<tr>" + ["Account", "Platform", "Safe", "Due", "Days left"].map((h) => head(h)).join("") + "</tr>" +
    items.map((i) => "<tr>" + cell(i.account.account) + cell(i.account.platform) + cell(i.account.safe) +
      cell(i.account.due === "" ? "no date" : i.account.due) +
      cell(i.account.due === "" ? "" : i.daysLeft < 0 ? "overdue by " + count(-i.daysLeft, "day") : String(i.daysLeft)) + "</tr>").join("") + "</table>";
}

function dueText(item: Due): string {
  return item.account.due === "" ? "no date" : item.daysLeft < 0 ? "overdue by " + count(-item.daysLeft, "day") : "due " + item.account.due;
}

function wouldGo(to: string, cc: string): string {
  return "<p><b>Test.</b> Would go to: " + escapeHtml(to) + (cc === "" ? "" : ", copy: " + escapeHtml(cc)) + "</p>";
}

function count(n: number, noun: string): string {
  return n + " " + noun + (n === 1 ? "" : "s");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ------------------------------------------------------------------ values
/** SM-<key>-<suffix> -> <key>; the key may hold dashes itself. */
function safeKey(safe: string): string {
  return safe.replace(/^SM-/i, "").replace(/-[^-]*$/, "");
}

function text(value: Cell): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function isTrue(value: Cell): boolean {
  return value === true || ["true", "wahr", "yes", "ja", "1"].indexOf(text(value).toLowerCase()) >= 0;
}

/** A date cell (Excel's day number, or ISO text) as yyyy-mm-dd; "" when it is neither. */
function isoDay(value: Cell): string {
  if (typeof value === "number") return value > 0 ? new Date((Math.floor(value) - EXCEL_EPOCH) * 86400000).toISOString().substring(0, 10) : "";
  const found = /^(\d{4}-\d{2}-\d{2})/.exec(text(value));
  return found ? found[1] : "";
}

/** A date with its time as a number to compare; 0 when unknown. */
function moment(value: Cell): number {
  if (typeof value === "number") return value;
  const parsed = /^\d{4}-\d{2}-\d{2}/.test(text(value)) ? Date.parse(text(value)) : NaN;
  return isNaN(parsed) ? 0 : parsed / 86400000 + EXCEL_EPOCH;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().substring(0, 10);
}

function isNote(value: string): boolean {
  return /^(total$|applied filters\b|angewendete filter\b|angewandte filter\b)/i.test(value) || isOmission(value);
}

function isOmission(value: string): boolean {
  return /omitted|truncated|exceed|ausgelassen|weggelassen|abgeschnitten|überschritten|überschreitet/i.test(value);
}
