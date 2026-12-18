// Shared content of the flow guide: the steps, their explanations and example mails.
// Used by index.html (overview) and password-reminders-designer.html (flows box by box).

/* ------------------------------------------------------------------ data objects */
const DATA = {
  settings: { label: "Settings", what: "Fixed values for this run: test or live, how far ahead to look, mailboxes." },
  today:    { label: "Today", what: "Today's date in Swiss time, yyyy-MM-dd." },
  files:    { label: "File list", what: "The newest files of the exports folder (SharePoint metadata, no content)." },
  reports:  { label: "Reports", what: "One entry per file: name, upload time, file id and what the Office Script read from it." },
  log:      { label: "Log", what: "The send log as text: every mail that went out before, with recipient, accounts and due date." },
  plan:     { label: "Plan result", what: "The finished mails (to, cc, subject, HTML) plus a log entry for each." },
  sent:     { label: "Sent", what: "The log entries of the mails that really went out in this run, with a time stamp." },
  logfile:  { label: "Send log file", what: "state/password-reminder-log.json in the data folder (…-test.json in test mode)." }
};

/* ------------------------------------------------------------------ the flow
   node: {id, title, kind, t (type class), ico, reads, writes, stop, children (loop), yes/no (condition), phase} */
const FLOW = [
  { phase: "1 · Prepare", sub: "fixed values and empty containers" },
  { id: "Mondays_at_8", title: "Mondays at 8", kind: "Trigger · Recurrence", t: "trigger", ico: "⏱", writes: [] },
  { id: "Settings", title: "Settings", kind: "Compose", ico: "{}", writes: ["settings"] },
  { id: "Today", title: "Today", kind: "Compose", ico: "{}", writes: ["today"] },
  { id: "Reports", title: "Reports", kind: "Initialize variable", ico: "x", writes: ["reports"] },
  { id: "Sent", title: "Sent", kind: "Initialize variable", ico: "x", writes: ["sent"] },
  { id: "Log", title: "Log", kind: "Initialize variable", ico: "x", writes: ["log"] },
  { phase: "2 · Read the exports", sub: "every Excel file is read once by the Office Script" },
  { id: "List_files", title: "List files", kind: "SharePoint · Get files", t: "sharepoint", ico: "SP", writes: ["files"] },
  { id: "Xlsx", title: "Xlsx", kind: "Filter array", ico: "▽", reads: ["files"], writes: ["files"] },
  { id: "Each_file", title: "Each file", kind: "Apply to each", loop: true, ico: "↻", reads: ["files"], children: [
      { id: "Read_file", title: "Read file", kind: "Excel · Run script", t: "excel", ico: "XL", reads: ["files", "today"] },
      { branches: [
          { label: "Read file succeeded", nodes: [ { id: "Keep_report", title: "Keep report", kind: "Append to array", ico: "x", writes: ["reports"] } ] },
          { label: "Read file failed or timed out", nodes: [ { id: "Keep_unreadable", title: "Keep unreadable", kind: "Append to array", ico: "x", writes: ["reports"] } ] }
      ] }
  ] },
  { id: "Readable", title: "Readable", kind: "Filter array", ico: "▽", reads: ["reports"] },
  { id: "Something_readable", title: "Something readable", kind: "Condition", cond: true, ico: "?", reads: ["reports"],
    yes: [], no: [ { id: "Stop_NoExport", title: "Stop: NoExport", kind: "Terminate · Failed", stop: true, ico: "■" } ] },
  { phase: "3 · Load the send log", sub: "who was reminded of what, and when" },
  { id: "Find_log", title: "Find log", kind: "SharePoint · Get file metadata using path", t: "sharepoint", ico: "SP", reads: ["logfile"] },
  { id: "Log_known", title: "Log known", kind: "Condition", cond: true, ico: "?",
    yes: [], no: [ { id: "Stop_LogUnreadable", title: "Stop: LogUnreadable", kind: "Terminate · Failed", stop: true, ico: "■" } ] },
  { id: "Log_exists", title: "Log exists", kind: "Condition", cond: true, ico: "?",
    yes: [ { id: "Get_log", title: "Get log", kind: "SharePoint · Get file content", t: "sharepoint", ico: "SP", reads: ["logfile"] },
           { id: "Use_log", title: "Use log", kind: "Set variable", ico: "x", writes: ["log"] } ],
    no: [] },
  { phase: "4 · Plan", sub: "all decisions are taken in one place" },
  { id: "Plan", title: "Plan", kind: "Excel · Run script", t: "excel", ico: "XL", reads: ["reports", "log", "settings", "today"], writes: ["plan"] },
  { phase: "5 · Send", sub: "one mail after the other" },
  { id: "Mails", title: "Mails", kind: "Apply to each", loop: true, ico: "↻", reads: ["plan"], children: [
      { id: "Send_reminder", title: "Send reminder", kind: "Outlook · Send an email (V2)", t: "outlook", ico: "@", reads: ["plan"] },
      { id: "Keep_sent", title: "Keep sent", kind: "Append to array", ico: "x", reads: ["plan"], writes: ["sent"] }
  ] },
  { phase: "6 · Record", sub: "what went out is added to the send log" },
  { id: "Something_sent", title: "Something sent", kind: "Condition", cond: true, ico: "?", reads: ["sent"],
    yes: [
      { id: "Find_log_again", title: "Find log again", kind: "SharePoint · Get file metadata using path", t: "sharepoint", ico: "SP", reads: ["logfile"] },
      { id: "Log_there", title: "Log there", kind: "Condition", cond: true, ico: "?",
        yes: [ { id: "Get_log_again", title: "Get log again", kind: "SharePoint · Get file content", t: "sharepoint", ico: "SP", reads: ["logfile"] },
               { id: "Update_log", title: "Update log", kind: "SharePoint · Update file", t: "sharepoint", ico: "SP", reads: ["sent"], writes: ["logfile"] } ],
        no: [ { id: "Log_missing", title: "Log missing", kind: "Condition", cond: true, ico: "?",
                yes: [ { id: "Create_log", title: "Create log", kind: "SharePoint · Create file", t: "sharepoint", ico: "SP", reads: ["sent"], writes: ["logfile"] } ],
                no:  [ { id: "Stop_LogNotWritten", title: "Stop: LogNotWritten", kind: "Terminate · Failed", stop: true, ico: "■" } ] } ] }
    ],
    no: [] },
  { phase: "7 · Check", sub: "the run is green only if every planned mail went out" },
  { id: "All_sent", title: "All sent", kind: "Condition", cond: true, ico: "?", reads: ["sent", "plan"],
    yes: [], no: [ { id: "Stop_NotAllSent", title: "Stop: NotAllSent", kind: "Terminate · Failed", stop: true, ico: "■" } ] }
];

/* ------------------------------------------------------------------ explanations
   in: what comes in · does: what happens · out: what is handed on · plus optional fail, tech, note */
const D = {
Mondays_at_8: {
  lead: "Starts the flow every Monday at 08:00 Swiss time, whether or not a new export was uploaded.",
  in: `<p>Nothing. A recurrence trigger has no input data.</p>`,
  does: `<ul><li>Fires once a week: frequency <i>Week</i>, interval 1, Monday, 08:00, time zone <i>W. Europe Standard Time</i> (follows summer time).</li>
<li>The sister flow <i>password reminders on new export</i> starts instead when a file lands in the exports folder. It waits 5 minutes for the second file and then runs exactly the same steps as here.</li></ul>`,
  out: `<p>A start signal. All following steps run once per Monday.</p>`,
  note: `Why a weekly run at all? Someone who was reminded and did nothing must be reminded again even if nobody uploads a new export. The send log (step <b>Plan</b>) makes sure nobody gets the same reminder twice within 7 days, no matter which of the two flows sends it.`
},
Settings: {
  lead: "Holds every value that differs between test and live, in one place.",
  in: `<p>Values written into the flow by <code>prepare_flows.py</code> when the flow was generated (the placeholders <code>__MODE__</code>, <code>__TEAM_MAILBOX__</code> and so on).</p>`,
  does: `<table><tr><th>Field</th><th>Test</th><th>Live</th><th>Meaning</th></tr>
<tr><td><code>mode</code></td><td>test</td><td>live</td><td>In test mode every mail goes to the tester only</td></tr>
<tr><td><code>leadDays</code></td><td>60</td><td>30</td><td>Remind when the password is due within this many days, or overdue</td></tr>
<tr><td><code>repeatDays</code></td><td>7</td><td>7</td><td>Same person, same account: at most one reminder in this many days</td></tr>
<tr><td><code>maxAgeDays</code></td><td>14</td><td>14</td><td>An export older than this is not trusted; reminders are put on hold</td></tr>
<tr><td><code>team</code></td><td colspan="2">team mailbox</td><td>CC on every reminder; gets accounts nobody else can be reminded about</td></tr>
<tr><td><code>testTo</code></td><td colspan="2">tester's address</td><td>Receives everything in test mode</td></tr>
<tr><td><code>gapsTo</code></td><td colspan="2">one fixed address</td><td>Receives the mail about gaps in the data</td></tr></table>`,
  out: `<p>A JSON object. It is passed as text to <b>Plan</b>, which reads every rule from it.</p>
<pre>{ "mode": "live", "leadDays": 30, "repeatDays": 7, "maxAgeDays": 14,
  "team": "team-mailbox@…", "testTo": "tester@…", "gapsTo": "data-owner@…" }</pre>`
},
Today: {
  lead: "Fixes today's date once, so every step of this run works with the same day.",
  in: `<p>The current time in UTC (<code>utcNow()</code>).</p>`,
  does: `<p>Converts it to Swiss time and keeps only the date.</p><pre>convertTimeZone(utcNow(), 'UTC', 'W. Europe Standard Time', 'yyyy-MM-dd')</pre>
<p>Without the conversion, a run shortly after midnight would count with yesterday's date.</p>`,
  out: `<p>A date such as <code>2026-12-21</code>. Used by <b>Read file</b> (which accounts are overdue) and <b>Plan</b> (days left, age of an export, last reminder).</p>`
},
Reports: {
  lead: "Creates an empty list that will collect one entry per Excel file.",
  in: `<p>Nothing.</p>`,
  does: `<p>Initializes the array variable <code>Reports</code> as <code>[]</code>. Power Automate requires variables to be declared at the top level, before any loop.</p>`,
  out: `<p>An empty list. Filled in the loop <b>Each file</b> by <b>Keep report</b> and <b>Keep unreadable</b>.</p>`
},
Sent: {
  lead: "Creates an empty list for the mails that really went out.",
  in: `<p>Nothing.</p>`,
  does: `<p>Initializes the array variable <code>Sent</code> as <code>[]</code>.</p>`,
  out: `<p>An empty list. Filled by <b>Keep sent</b> after each successful mail, written to the send log at the end.</p>`,
  note: `The list is filled only after a mail went out. If the flow breaks off halfway, the log still knows exactly which mails were sent, and the next run sends only the rest.`
},
Log: {
  lead: "Starts with an empty send log, for the case that there is none yet.",
  in: `<p>Nothing.</p>`,
  does: `<p>Initializes the string variable <code>Log</code> with the text <code>[]</code> (an empty JSON list). If a log file exists, <b>Use log</b> overwrites it later.</p>`,
  out: `<p>The text <code>[]</code>. On the very first run it stays like that: nobody has been reminded yet.</p>`
},
List_files: {
  lead: "Asks SharePoint which files are in the exports folder.",
  in: `<p>Site, library and folder of the exports folder (filled in by <code>prepare_flows.py</code>).</p>`,
  does: `<ul><li>Lists the files, <b>newest upload first</b> (<code>Created desc</code>), at most 20.</li>
<li>Reads metadata only: file name, id, upload time. No content yet.</li>
<li>File names do not matter. The team can upload the exports under any name.</li></ul>`,
  out: `<p>A list of file entries, for example:</p><pre>[ { "{FilenameWithExtension}": "CyberArk export.xlsx",
    "{Identifier}": "…", "Created": "2026-12-17T09:12:00Z" },
  { "{FilenameWithExtension}": "Entitlements log.xlsx", … }, … ]</pre>`
},
Xlsx: {
  lead: "Keeps only Excel files.",
  in: `<p>The file list from <b>List files</b>.</p>`,
  does: `<p>Filter array: keeps entries whose name ends in <code>.xlsx</code> (case does not matter). A PDF, a CSV or a Word file in the folder is ignored silently.</p>
<pre>endsWith(toLower(item()?['{FilenameWithExtension}']), '.xlsx')</pre>`,
  out: `<p>The same entries, only <code>.xlsx</code>, still newest first.</p>`
},
Each_file: {
  lead: "Reads the six newest Excel files, one after the other.",
  in: `<p>The Excel files from <b>Xlsx</b>.</p>`,
  does: `<ul><li>Takes the <b>first 6</b> (<code>take(body('Xlsx'), 6)</code>), the six newest uploads. Older files are not needed: <b>Plan</b> only uses the newest export of each kind, and six leave room for a wrong or duplicate upload.</li>
<li>Concurrency 1: files are read one after the other. Excel Online does not like several scripts on one connection at once.</li>
<li>For each file: <b>Read file</b>, then either <b>Keep report</b> or <b>Keep unreadable</b>.</li></ul>`,
  out: `<p>Nothing directly. The result is in the variable <code>Reports</code>: one entry per file.</p>`
},
Read_file: {
  lead: "Runs the Office Script on one Excel file and gets back what is in it, as compact data.",
  in: `<ul><li>The file id of the current file.</li><li>Script parameters: <code>mode = extract</code>, <code>today</code>. The other three parameters are <code>-</code> (not used in this mode).</li></ul>`,
  does: `<p>The Office Script <i>Access Approvals read export</i> reads the first worksheet. It changes nothing in the file and sends nothing.</p>
<ol><li><b>Recognise the export.</b> Searches the first 15 rows for the header:
  <ul><li><code>SAFE</code> + <code>RotationTargetDate</code> → <b>CyberArk</b> export</li>
  <li><code>AccessRightName</code> + <code>Email Address</code> → <b>Entitlements</b> log</li>
  <li>neither → <i>not recognised</i></li></ul></li>
<li><b>Skip report notes.</b> Rows with only one filled cell such as <i>Total</i> or <i>Applied filters</i> are not data. If a note says rows were <i>omitted / truncated</i>, the file is marked <b>INCOMPLETE</b>.</li>
<li><b>CyberArk export:</b> keeps rows with Team = <i>Social Media</i> that are not deleted. Per account: safe, user name, platform, due date (<code>RotationTargetDate</code>) and the <b>join key</b>: the safe name without <code>SM-</code> and without its last ending (<code>SM-00012345-OZM</code> → <code>00012345</code>). It also works out the day the report was produced (due date minus <code>DaysUntilRotationDue</code>).</li>
<li><b>Entitlements log:</b> keeps rows whose right ends in <code>_PWADM</code>. Per person and right, only the <b>newest row</b> (<code>UpdateDate</code>) counts. That row must be <i>Active</i> and valid today (<code>VALIDFROM</code>/<code>VALIDTO</code>). With a valid e-mail address the person becomes an Access Admin for the join key (<code>00012345_PWADM</code> → <code>00012345</code>); without one, they go on a separate list.</li></ol>`,
  out: `<p>The script result. <code>ok</code> is true only if something was kept and the file is complete.</p>
<pre>{ "ok": true, "kind": "CyberArk", "rows": 412, "kept": 96,
  "lines": ["Data rows: 412", "Social media accounts, not deleted: 96", …],
  "data": "{\\"exportDay\\":\\"2026-12-17\\",\\"accounts\\":[{\\"key\\":\\"SM-00012345-OZM/…\\",
           \\"safe\\":\\"SM-00012345-OZM\\",\\"join\\":\\"00012345\\",\\"due\\":\\"2027-01-09\\",…}]}",
  "mails": [] }</pre>
<p>For the entitlements log, <code>data</code> holds <code>holders</code> (join, name, e-mail) and <code>withoutEmail</code>.</p>`,
  link: ["s_main", "Inside the Office Script: extract"],
  fail: `If the script fails or times out (often: the file is open in Excel, or the Office Script was not updated), the loop does not stop. <b>Keep unreadable</b> runs instead.`
},
Keep_report: {
  lead: "Adds the result of a successfully read file to the list.",
  in: `<p>The current file entry and the result of <b>Read file</b>.</p>`,
  does: `<p>Runs only if <b>Read file</b> succeeded. Appends one entry to <code>Reports</code>.</p>`,
  out: `<pre>{ "file": "CyberArk export.xlsx", "created": "2026-12-17T09:12:00Z",
  "id": "…", "report": { "ok": true, "kind": "CyberArk", … } }</pre>
<p>A file that was read but not recognised also lands here, with <code>kind: "unknown"</code>. <b>Plan</b> simply does not pick it.</p>`
},
Keep_unreadable: {
  lead: "Notes that a file could not be read, so Plan can react to it.",
  in: `<p>The current file entry.</p>`,
  does: `<p>Runs only if <b>Read file</b> failed or timed out (configured with <i>run after: has failed, has timed out</i>; the dotted connector in the designer). Appends an entry <b>without</b> <code>id</code> and <code>report</code>.</p>`,
  out: `<pre>{ "file": "Entitlements log.xlsx", "created": "2026-12-18T07:55:00Z" }</pre>
<p><b>Plan</b> sees it. If this unreadable file is newer than the export it would otherwise use, reminders are put on hold: the newest data might say something different.</p>`
},
Readable: {
  lead: "Keeps the files that the script could read.",
  in: `<p>The variable <code>Reports</code>.</p>`,
  does: `<p>Filter array: keeps entries that have an <code>id</code>, so everything from <b>Keep report</b>.</p><pre>not(empty(item()?['id']))</pre>`,
  out: `<p>The readable files, newest first. <b>Something readable</b> checks that there is at least one; <b>Plan</b> uses the first one as the workbook to run in.</p>`
},
Something_readable: {
  lead: "Stops the run if not a single Excel file could be read.",
  in: `<p>The list from <b>Readable</b>.</p>`,
  does: `<p>True if the list has at least one entry: the flow simply continues. False: <b>Stop: NoExport</b>.</p>`,
  out: `<p>Nothing new. Either the run continues, or it ends red.</p>`,
  note: `Why stop here and not in Plan? An Office Script always needs a workbook to run in, even for planning. Without a single readable file there is nowhere to run Plan.`
},
Stop_NoExport: {
  lead: "Ends the run red: there is no readable Excel file in the exports folder.",
  in: `<p>Reached from <b>Something readable</b> → False.</p>`,
  does: `<p>Terminate, status <i>Failed</i>, code <code>NoExport</code>, message <i>No readable Excel file in the exports folder.</i></p>`,
  out: `<p>The run ends. No mail goes out, the send log stays untouched.</p>`,
  fail: `What to do: upload the exports as <code>.xlsx</code>, make sure nobody has them open in Excel, and check that the Office Script is the current version.`
},
Find_log: {
  lead: "Looks for the send log file in the data folder.",
  in: `<p>Path <code>&lt;data folder&gt;/state/password-reminder-log.json</code> (test mode: <code>…-log-test.json</code>, so tests never mix with real reminders).</p>`,
  does: `<p>Asks SharePoint for the file's metadata. Configured so that the flow continues even if this step fails, because <i>file not found</i> is a normal answer on the first run.</p>`,
  out: `<p>A status code and, if found, the file id:</p><ul><li><b>200</b>: the log exists</li><li><b>404</b>: no log yet (first run)</li><li>anything else: SharePoint did not answer properly</li></ul>`
},
Log_known: {
  lead: "Makes sure we know for certain whether a log exists, before anything is sent.",
  in: `<p>The status code of <b>Find log</b>.</p>`,
  does: `<p>True if the code is 200 or 404: we know the answer, the run continues. Any other code (no permission, SharePoint down): <b>Stop: LogUnreadable</b>.</p>`,
  out: `<p>Nothing new.</p>`,
  note: `This is the guard against duplicate mails. Without the log the flow would think nobody had been reminded and would remind everyone again. It is better to send nothing.`
},
Stop_LogUnreadable: {
  lead: "Ends the run red without sending anything, because the send log could not be read.",
  in: `<p>Reached from <b>Log known</b> → False.</p>`,
  does: `<p>Terminate, status <i>Failed</i>, code <code>LogUnreadable</code>, message <i>The send log could not be read. Nothing was sent.</i></p>`,
  out: `<p>The run ends. No mail, no change to the log. The next run tries again.</p>`
},
Log_exists: {
  lead: "Reads the log if there is one.",
  in: `<p>The status code of <b>Find log</b>.</p>`,
  does: `<p>True (200): <b>Get log</b> and <b>Use log</b>. False (404): nothing; the variable <code>Log</code> stays <code>[]</code>.</p>`,
  out: `<p>The variable <code>Log</code> holds the send log as text.</p>`
},
Get_log: {
  lead: "Downloads the content of the send log.",
  in: `<p>The file id from <b>Find log</b>.</p>`,
  does: `<p>SharePoint <i>Get file content</i>, without content type guessing. The answer is base64 encoded.</p>`,
  out: `<p><code>{ "$content-type": "…", "$content": "W3siYXQiOi…" }</code></p>`
},
Use_log: {
  lead: "Puts the log text into the variable Log.",
  in: `<p>The base64 content from <b>Get log</b>.</p>`,
  does: `<p>Decodes it: <code>base64ToString(body('Get_log')?['$content'])</code>.</p>`,
  out: `<p>The send log as JSON text: a list of runs, each with the mails it sent.</p>
<pre>[ { "kind": "reminder", "at": "2026-12-14T07:01:12Z",
    "entries": [ { "to": "admin@…", "cc": "team-mailbox@…",
      "accounts": [ { "key": "SM-00012345-OZM/…", "due": "2027-01-09",
                      "safe": "SM-00012345-OZM", "account": "…" } ] } ] },
  { "kind": "gaps", "at": "…", "entries": [ … ] } ]</pre>`
},
Plan: {
  lead: "The brain of the flow: decides which mails go out now and writes them completely.",
  in: `<p>The Office Script again, this time in <code>mode = plan</code>, with four text parameters:</p>
<ul><li><code>today</code>: from <b>Today</b></li><li><code>reports</code>: the variable <code>Reports</code> as text (all extracts)</li>
<li><code>log</code>: the send log from <b>Log</b></li><li><code>settings</code>: from <b>Settings</b></li></ul>
<p>It runs in the first readable workbook, but in this mode it does <b>not</b> read the workbook. The workbook is only where the script runs.</p>`,
  does: `<ol>
<li><b>Pick the exports.</b> The newest CyberArk export and the newest entitlements log, by upload time.</li>
<li><b>Hold if the data cannot be trusted.</b> No reminder goes out, only one <i>Password reminders on hold</i> mail to the team, if:
  <ul><li>one of the two exports is missing,</li><li>a newer file could not be read,</li><li>the export is incomplete or a column is missing,</li>
  <li>the export is older than 14 days (the earlier of upload day and report day),</li><li>fewer than half of the accounts find an Access Admin (wrong filter in the entitlements report).</li></ul></li>
<li><b>Join.</b> Accounts and Access Admins meet on the join key: <code>SM-00012345-OZM</code> ↔ <code>00012345_PWADM</code>.</li>
<li><b>Pick the accounts.</b> Due within <code>leadDays</code> (30, test 60), overdue, or without a due date.</li>
<li><b>Pick the people.</b> Every Access Admin of the account. Nobody, or no due date → the team mailbox instead.</li>
<li><b>Skip recent reminders.</b> Same person, same account, same due date, reminded less than 7 days ago → not now. A new due date (password was changed) starts afresh.</li>
<li><b>One mail per person</b> with all their accounts in one table, CC team mailbox. Subject starts with <i>Overdue:</i> if one of them is late.</li>
<li><b>Gap mail</b> to <code>gapsTo</code>: accounts without an Access Admin, accounts without a due date, <code>_PWADM</code> rights without a safe, active Access Admins without e-mail. Sent if a gap is new, otherwise at most once a week. New gaps are marked <i>new</i>.</li>
<li><b>Test mode:</b> instead of the real mails, one overview to the tester (one row per account: due, Access Admins, who would get a mail now) plus the gap mail and up to 5 sample reminders, all to the tester.</li></ol>`,
  out: `<p>The finished mails. Each carries its own log entry, so the flow can record exactly what went out.</p>
<pre>{ "ok": true, "lines": ["Accounts: 96, with an Access Admin: 91", "Reminder mails now: 7", …],
  "mails": [
    { "to": "admin@…", "cc": "team-mailbox@…",
      "subject": "Please change the password of 2 social media accounts",
      "html": "&lt;p&gt;Hello …",
      "log": { "kind": "reminder", "entries": [ { "to": "admin@…", "accounts": [ … ] } ] } },
    … ] }</pre>
<p>Log kinds: <code>reminder</code>, <code>team</code>, <code>gaps</code>, <code>held</code> (no entries: sent on every run until the data is fixed), in test mode <code>test</code> (the overview carries all entries, so a second test run shows 0) and <code>sample</code> (no entries).</p>`,
  link: ["s_plan", "Inside the Office Script: plan"],
  fail: `A red <i>Plan</i> step almost always means the Office Script in Excel is not the current version (first line <code>// VERSION 4</code>), or the workbook is open.`
},
Mails: {
  lead: "Sends the planned mails one by one.",
  in: `<p><code>body('Plan')?['result']?['mails']</code>, the list from <b>Plan</b>. Empty list → nothing to do.</p>`,
  does: `<p>Concurrency 1: one mail after the other. Per mail: <b>Send reminder</b>, then <b>Keep sent</b>. If one mail fails, the loop carries on with the next.</p>`,
  out: `<p>The variable <code>Sent</code> with one entry per mail that went out.</p>`
},
Send_reminder: {
  lead: "Sends one mail via Outlook.",
  in: `<p>The current mail from the plan: <code>to</code>, <code>cc</code>, <code>subject</code>, <code>html</code>.</p>`,
  does: `<ul><li>Outlook <i>Send an email (V2)</i>, importance normal.</li>
<li>CC only if the plan gave one (otherwise <code>null</code>, so Outlook does not complain about an empty CC).</li>
<li>Sensitivity label: the classification chosen in <code>prepare_flows.py</code>.</li>
<li>From: the shared mailbox if one was set up (see <code>ABSENDER.md</code>), otherwise the flow owner.</li></ul>`,
  out: `<p>A mail in the recipient's inbox. To the flow only <i>succeeded</i> or <i>failed</i>.</p>`
},
Keep_sent: {
  lead: "Notes that this mail went out, with the time.",
  in: `<p>The log entry of the current mail (<code>items('Mails')?['log']</code>).</p>`,
  does: `<p>Runs only if <b>Send reminder</b> succeeded. Adds the send time and appends it to <code>Sent</code>.</p><pre>setProperty(items('Mails')?['log'], 'at', utcNow())</pre>`,
  out: `<pre>{ "kind": "reminder", "at": "2026-12-21T07:01:40Z",
  "entries": [ { "to": "admin@…", "cc": "team-mailbox@…", "accounts": [ … ] } ] }</pre>`
},
Something_sent: {
  lead: "Writes the log only if at least one mail went out.",
  in: `<p>The variable <code>Sent</code>.</p>`,
  does: `<p>Runs after <b>Mails</b> in every case (succeeded, failed, timed out, skipped). Even when some mails failed, the ones that did go out must be recorded.</p>
<p>True (Sent not empty): <b>Find log again</b> → <b>Log there</b>. False: nothing to record.</p>`,
  out: `<p>An updated or new send log file.</p>`
},
Find_log_again: {
  lead: "Looks for the log a second time, just before writing.",
  in: `<p>The same path as <b>Find log</b>.</p>`,
  does: `<p>Asks SharePoint again instead of reusing the result from the start of the run. The sister flow may have written to the log in the meantime; this way its entries are not lost.</p>`,
  out: `<p>Status code (200 / 404 / other) and file id.</p>`
},
Log_there: {
  lead: "Update the existing log, or create a new one.",
  in: `<p>The status code of <b>Find log again</b>.</p>`,
  does: `<p>True (200): <b>Get log again</b> and <b>Update log</b>. False: <b>Log missing</b> decides.</p>`,
  out: `<p>Nothing new.</p>`
},
Get_log_again: {
  lead: "Downloads the current content of the log.",
  in: `<p>The file id from <b>Find log again</b>.</p>`,
  does: `<p>SharePoint <i>Get file content</i>.</p>`,
  out: `<p>The log as base64, as in <b>Get log</b>.</p>`
},
Update_log: {
  lead: "Adds this run's mails to the log.",
  in: `<p>The current log content and the variable <code>Sent</code>.</p>`,
  does: `<p>Merges both lists and writes the file back.</p><pre>string(union(json(base64ToString(…$content)), variables('Sent')))</pre><p><code>union</code> also drops exact duplicates.</p>`,
  out: `<p>The updated file <code>state/password-reminder-log.json</code>. The next run (Monday or new export) reads it in <b>Find log</b>.</p>`
},
Log_missing: {
  lead: "Distinguishes 'no log yet' from 'SharePoint problem'.",
  in: `<p>The status code of <b>Find log again</b>.</p>`,
  does: `<p>True (404): <b>Create log</b>. False (any other code): <b>Stop: LogNotWritten</b>.</p>`,
  out: `<p>Nothing new.</p>`
},
Create_log: {
  lead: "Creates the log on the first run.",
  in: `<p>The variable <code>Sent</code>.</p>`,
  does: `<p>SharePoint <i>Create file</i> in <code>&lt;data folder&gt;/state</code> with the name of the log file.</p>`,
  out: `<p>A new file containing this run's mails as a JSON list.</p>`
},
Stop_LogNotWritten: {
  lead: "Ends the run red: mails went out but could not be recorded.",
  in: `<p>Reached from <b>Log missing</b> → False.</p>`,
  does: `<p>Terminate, status <i>Failed</i>, code <code>LogNotWritten</code>, message <i>Mails were sent, but the send log could not be written.</i></p>`,
  out: `<p>The run ends.</p>`,
  fail: `Report this before the next run. The next run does not know about these mails and would send them again.`
},
All_sent: {
  lead: "Final check: did every planned mail go out?",
  in: `<p>The number of entries in <code>Sent</code> and the number of mails in the plan.</p>`,
  does: `<p>True if both numbers are equal <b>and</b> Plan returned a result. Then the run ends green. Otherwise <b>Stop: NotAllSent</b>.</p>`,
  out: `<p>The final status of the run.</p>`
},
Stop_NotAllSent: {
  lead: "Ends the run red because at least one mail did not go out.",
  in: `<p>Reached from <b>All sent</b> → False.</p>`,
  does: `<p>Terminate, status <i>Failed</i>, code <code>NotAllSent</code>, message <i>Not every reminder could be sent. The next run tries the missing ones again.</i></p>`,
  out: `<p>The run ends. The mails that did go out are already in the log.</p>`,
  note: `Self-healing: only sent mails are logged, so the next run plans exactly the missing ones again.`
}
};

/* ------------------------------------------------------------------ the Office Script (read-export.ts, version 4) */
const SCRIPT = [
  { phase: "Entry", sub: "one script, two jobs" },
  { id: "s_main", title: "main()", kind: "Entry point · picks the mode", t: "fn", ico: "ƒ", cond: true, reads: ["today"],
    labels: ["mode = extract · from Read file", "mode = plan · from Plan"],
    yes: [
      { id: "s_range", title: "Read the worksheet", kind: "Excel API · getUsedRange", t: "excel", ico: "XL", writes: ["workbook"] },
      { id: "s_readExport", title: "readExport()", kind: "Recognise · split notes", t: "fn", ico: "ƒ", reads: ["workbook"] },
      { id: "s_readVault", title: "readVault()", kind: "CyberArk → accounts", t: "fn", ico: "ƒ", reads: ["workbook"] },
      { id: "s_readEntitlements", title: "readEntitlements()", kind: "Entitlements → Access Admins", t: "fn", ico: "ƒ", reads: ["workbook"] },
      { id: "s_complete", title: "Complete?", kind: "Sets ok · returns result", t: "fn", ico: "✓", writes: ["reports"] }
    ],
    no: [
      { id: "s_plan", title: "plan() · pick exports", kind: "Newest of each kind", t: "fn", ico: "ƒ", reads: ["reports"] },
      { id: "s_hold", title: "Trust check", kind: "→ held() if not usable", t: "fn", ico: "!", reads: ["reports", "settings", "today"] },
      { id: "s_join", title: "Join", kind: "Accounts ↔ Access Admins", t: "fn", ico: "⋈", reads: ["reports"] },
      { id: "s_lastSent", title: "Last reminders", kind: "Send log → lookup", t: "fn", ico: "ƒ", reads: ["log"] },
      { id: "s_select", title: "Who gets what", kind: "Window · people · 7-day rule", t: "fn", ico: "ƒ", reads: ["settings", "today"] },
      { id: "s_mails", title: "Write the mails", kind: "personMail() · teamMail()", t: "mail", ico: "@", writes: ["plan"] },
      { id: "s_gaps", title: "Gaps in the data", kind: "findGaps() · gapMail()", t: "mail", ico: "@", writes: ["plan"] },
      { id: "s_test", title: "Test mode", kind: "testMails()", t: "mail", ico: "@", reads: ["settings"], writes: ["plan"] }
    ] },
  { phase: "Building blocks", sub: "small helpers used throughout" },
  { id: "s_helpers", title: "Helpers", kind: "safeKey · isoDay · moment · daysBetween · isNote", t: "fn", ico: "ƒ" },
  { id: "s_rules", title: "Rules for changing the script", kind: "Learned in the real environment", t: "fn", ico: "!" }
];

Object.assign(DATA, { workbook: { label: "Worksheet", what: "The cells of the first worksheet of one export (extract mode only)." } });

Object.assign(D, {
s_main: {
  lead: "The function Excel calls. It decides from the parameter mode which of the two jobs to do.",
  in: `<p>The workbook in which the flow runs the script, plus five text parameters:</p>
<table><tr><th>Parameter</th><th>from Read file</th><th>from Plan</th></tr>
<tr><td><code>mode</code></td><td>extract</td><td>plan</td></tr>
<tr><td><code>today</code></td><td colspan="2">the date from step <i>Today</i></td></tr>
<tr><td><code>reports</code></td><td>-</td><td>all extracts as JSON text</td></tr>
<tr><td><code>log</code></td><td>-</td><td>the send log as JSON text</td></tr>
<tr><td><code>settings</code></td><td>-</td><td>the Settings object as JSON text</td></tr></table>
<p>Office Scripts take only simple values (text, numbers), which is why lists and objects travel as JSON text and are parsed here.</p>`,
  does: `<pre>if (mode === "plan")
  return plan(today, JSON.parse(reports), JSON.parse(log), JSON.parse(settings));
const cells = workbook.getWorksheets()[0].getUsedRange(true).getValues();
const result = readExport(cells, today);
if (mode !== "extract") result.data = "";   // "check" (test flow): counts only</pre>
<ul><li><b>plan</b>: the workbook is not touched. It only serves as the place where the script runs.</li>
<li><b>extract</b>: reads the first worksheet of this file.</li>
<li><b>check</b>: the same as extract, without the data. Used by the test flow in <code>TEST-EXPORT-ORDNER.md</code>.</li></ul>`,
  out: `<p>Always the same shape, the <code>ScriptResult</code>:</p>
<pre>{ ok, kind, rows, kept, lines[], data, mails[] }</pre>
<p><code>data</code> is filled in extract mode, <code>mails</code> in plan mode. The flow reads it as <code>body('…')?['result']</code>.</p>`,
  link: ["Read_file", "Back to the flow: Read file"]
},
s_range: {
  lead: "Takes all filled cells of the first worksheet in one go.",
  in: `<p>The workbook of the current file.</p>`,
  does: `<p><code>getUsedRange(true).getValues()</code>: the rectangle from the first to the last filled cell, values only (no formatting). Dates arrive as Excel day numbers (e.g. <code>46395</code>), not as text.</p>
<p>This is the only place that touches the workbook. Reading everything at once is much faster than reading cell by cell, because every Excel call is a round trip to the server.</p>`,
  out: `<p>A two-dimensional list: <code>cells[row][column]</code>.</p>`
},
s_readExport: {
  lead: "Works out which export this is, and separates data rows from report notes.",
  in: `<p>The cells and today's date.</p>`,
  does: `<ol><li><b>Find the header</b> in the first 15 rows (exports from the reporting tool may have a title above it):
<ul><li><code>SAFE</code> and <code>RotationTargetDate</code> → <code>kind = "CyberArk"</code></li>
<li><code>AccessRightName</code> and <code>Email Address</code> → <code>kind = "Entitlements"</code></li></ul></li>
<li><b>Sort the rows.</b> Empty rows are skipped. A row with <b>exactly one filled cell</b> that reads like a note (<i>Total</i>, <i>Applied filters…</i>, or a message that rows were <i>omitted / truncated / ausgelassen</i>) is a note, not data. All other rows below the header are data.</li>
<li>No header found → <i>Not recognised</i>, <code>ok = false</code>, done.</li>
<li>Otherwise hand the rows to <b>readVault()</b> or <b>readEntitlements()</b>.</li></ol>`,
  out: `<p>Header, data rows and notes for the next function; the line <i>Data rows: n</i> in <code>lines</code>.</p>`,
  note: `The column positions are looked up by name, never by position. If the team adds or moves a column in the report, nothing breaks.`
},
s_readVault: {
  lead: "CyberArk export: one entry per social media account, with its due date and join key.",
  in: `<p>Header and data rows of a CyberArk export.</p>`,
  does: `<ol><li>Checks that <code>Team</code>, <code>Deleted</code> and <code>USERNAME</code> exist; otherwise <i>Missing column</i> and stop.</li>
<li>Keeps rows with <code>Team = Social Media</code> that are not <code>Deleted</code> (<i>true, wahr, yes, ja, 1</i> all count as deleted).</li>
<li>Per row an <code>Account</code>:
<pre>key      "SM-00012345-OZM/Instagram Profile Careers"   safe + account name, unique
safe     "SM-00012345-OZM"
join     "00012345"        safeKey(): without SM- and the last ending
account  user name     platform  ADDRESS column
due      "2027-01-09"   from RotationTargetDate, "" if unreadable</pre></li>
<li><b>Day of the export:</b> the report writes the due date and <code>DaysUntilRotationDue</code>. Due date minus days left gives the day the report was produced. Plan uses it to judge how old the data really is, even if the file was uploaded later.</li>
<li>Counts for the lines: due within 30 days, overdue, without a date.</li></ol>`,
  out: `<pre>data = { "exportDay": "2026-12-17", "accounts": [ {…}, … ], "holders": [] }
kept = number of accounts</pre>`
},
s_readEntitlements: {
  lead: "Entitlements log: who is an Access Admin of which safe right now.",
  in: `<p>Header and data rows of the entitlements log.</p>`,
  does: `<ol><li>Checks that <code>Status</code>, <code>UpdateDate</code> and <code>VALIDTO</code> exist.</li>
<li>Keeps only rights ending in <code>_PWADM</code> (password admin).</li>
<li><b>Newest row wins.</b> The log keeps history: a person can have an old <i>Active</i> row and a newer <i>Removed</i> row for the same right. Per right and person (GPN, otherwise e-mail) only the row with the latest <code>UpdateDate</code> counts.</li>
<li>That row must be <i>Active</i> and valid today: <code>VALIDFROM</code> ≤ today ≤ <code>VALIDTO</code>.</li>
<li><code>00012345_PWADM</code> → join key <code>00012345</code>, the same key as in the CyberArk export.</li>
<li>With a valid e-mail → <code>holders</code>. Without → <code>withoutEmail</code> (reported later as a gap).</li></ol>`,
  out: `<pre>data = { "exportDay": "", "accounts": [],
  "holders": [ { "join": "00012345", "name": "Jane", "email": "jane.doe@…" }, … ],
  "withoutEmail": [ { "join": "00067890", "name": "John Roe", "email": "" } ] }</pre>`
},
s_complete: {
  lead: "Decides whether this file can be trusted, and returns the result to the flow.",
  in: `<p>The notes found by readExport() and the count of kept rows.</p>`,
  does: `<ul><li>Each note (except <i>Total</i>) is added to <code>lines</code>, so it is visible in the test mails.</li>
<li>A note about left-out rows → <b>INCOMPLETE</b>. The reporting tool cuts large exports silently except for this note; reminders based on half a list would be wrong.</li>
<li><code>ok = not incomplete and kept &gt; 0</code>.</li></ul>`,
  out: `<p>The <code>ScriptResult</code> back to the flow step <i>Read file</i>, which stores it in <code>Reports</code> via <i>Keep report</i>.</p>`,
  link: ["Keep_report", "Back to the flow: Keep report"]
},
s_plan: {
  lead: "Plan mode starts: from all extracts, take the newest CyberArk export and the newest entitlements log.",
  in: `<p><code>reports</code>: the list from the flow, one entry per file (<code>file</code>, <code>created</code>, maybe <code>report</code>).</p>`,
  does: `<p>Sorts by upload time, newest first, and takes the first entry of each <code>kind</code>. Files of unknown kind are simply passed over. Which file name was used does not matter.</p>`,
  out: `<p><code>vault</code> (CyberArk) and <code>rights</code> (entitlements), or nothing if one is missing.</p>`,
  link: ["Plan", "Back to the flow: Plan"]
},
s_hold: {
  lead: "Nothing goes out on data that cannot be trusted. Instead, one mail tells the team why.",
  in: `<p>The two chosen files, all files, <code>settings.maxAgeDays</code> (14), today.</p>`,
  does: `<p>Collects reasons to hold:</p>
<ul><li>No CyberArk export / no entitlements export among the files.</li>
<li>A file that could not be read is <b>newer</b> than one of the chosen exports. It might be the fresh export.</li>
<li>A chosen export has <code>ok = false</code> (incomplete, missing column).</li>
<li>A chosen export is older than 14 days. Age counts from the earlier of upload day and report day.</li></ul>
<p>After the join (next box) one more check: if <b>fewer than half</b> of the accounts find an Access Admin, the entitlements report was probably filtered wrongly.</p>
<p>Any reason → <code>held()</code> returns at once.</p>`,
  out: `<p>Either nothing (continue), or the final result with exactly one mail:</p>
<pre>to: team mailbox   subject: "Password reminders on hold: export missing or not usable"
log: { kind: "held", entries: [] }</pre>
<p>Because the entries are empty, this mail is not remembered and comes again on every run until the data is fixed.</p>`
},
s_join: {
  lead: "Brings accounts and Access Admins together on the join key.",
  in: `<p><code>accounts</code> from the CyberArk extract, <code>holders</code> from the entitlements extract.</p>`,
  does: `<p>Builds a lookup <code>join → list of Access Admins</code>, each e-mail only once per key.</p>
<pre>"00012345" → [ jane.doe@…, max.muster@… ]
"00067890" → [ … ]</pre>
<p>An account <code>SM-00012345-OZM</code> finds its admins via <code>byJoin.get("00012345")</code>. Then the half-check from the trust check runs.</p>`,
  out: `<p>The lookup <code>byJoin</code> and the count <i>accounts with an Access Admin</i>.</p>`
},
s_lastSent: {
  lead: "Turns the send log into a quick answer to: when was this person last reminded of this account and this due date?",
  in: `<p>The send log: a list of runs, each with entries (<code>to</code>, <code>accounts[]</code> with <code>key</code> and <code>due</code>).</p>`,
  does: `<p>For every logged account builds the key <code>recipient | account key | due date</code> and keeps the latest day.</p>
<pre>"jane.doe@…|SM-00012345-OZM/Instagram Profile Careers|2027-01-09" → "2026-12-14"</pre>
<p>The due date is part of the key on purpose: once the password is changed, CyberArk shows a new due date, the key no longer matches, and the account starts afresh.</p>`,
  out: `<p>The lookup <code>lastSent</code>.</p>`
},
s_select: {
  lead: "For each account: is it due, who should hear about it, and was that person reminded lately?",
  in: `<p>Accounts, <code>byJoin</code>, <code>lastSent</code>, <code>leadDays</code> (30 / test 60), <code>repeatDays</code> (7), today.</p>`,
  does: `<ol><li><b>In the window?</b> Days left = due date − today. Skip if more than <code>leadDays</code>. Overdue (negative) and <i>no due date</i> stay in.</li>
<li><b>Who?</b> All Access Admins of the account. No admin, or no due date → the team mailbox instead.</li>
<li><b>7-day rule.</b> Per person: reminded of this account and due date less than 7 days ago → skip now (<i>already reminded</i>).</li>
<li>Everyone else is added to their own <b>group</b>: one group per e-mail address, the team mailbox has its own group.</li>
<li>Each group sorted by days left (most urgent first).</li></ol>
<p>On the side, one row per account is kept for the test overview: due, all admins, who gets a mail now, who is waiting.</p>`,
  out: `<pre>groups:  jane.doe@… → [ SM-00012345-OZM (−3 days), SM-00067890-OZM (12 days) ]
orphans: team mailbox → [ SM-00011002-OZM (no Access Admin) ]</pre>`
},
s_mails: {
  lead: "Writes one complete mail per person, and one for the team.",
  in: `<p>The groups from the previous box, settings.</p>`,
  does: `<ul><li><b>personMail()</b>: to the Access Admin, CC team mailbox. Subject <i>Please change the password of 2 social media accounts</i>, or <i>Overdue: …</i> if any is late. Body: greeting by first name, a table (account, platform, safe, due, days left), the 180-day rule, and that the mail repeats about weekly until CyberArk shows the change.</li>
<li><b>teamMail()</b>: to the team mailbox. <i>No Access Admin or no due date: n accounts</i>.</li>
<li>All text is HTML-escaped, so names with <code>&lt;</code> or <code>&amp;</code> cannot break the mail.</li>
<li>Every mail carries its <b>log entry</b>: recipient, CC, and per account key, due date, safe and account name.</li></ul>`,
  out: `<pre>{ to, cc, subject, html,
  log: { kind: "reminder" | "team", entries: [ { to, cc, accounts: [ {key, due, safe, account} ] } ] } }</pre>`
},
s_gaps: {
  lead: "Collects everything that stops a reminder from reaching the right person, for one fixed recipient.",
  in: `<p>Accounts, <code>byJoin</code>, <code>withoutEmail</code>, <code>lastSent</code>, <code>gapsTo</code>.</p>`,
  does: `<p><b>findGaps()</b> finds four kinds:</p>
<table><tr><th>Kind</th><th>Meaning</th></tr>
<tr><td>admin</td><td>Account without an Access Admin (shows which <code>_PWADM</code> right was looked for)</td></tr>
<tr><td>date</td><td>Account without a due date</td></tr>
<tr><td>safe</td><td><code>_PWADM</code> right whose key matches no social media safe; often the counterpart of an account without admin, spelled differently</td></tr>
<tr><td>email</td><td>Active Access Admin without e-mail address</td></tr></table>
<p>Each gap has a stable key (e.g. <code>gap:admin:SM-00011002-OZM/…</code>) that goes into the send log. <b>gapMail()</b> is written if any gap is <b>new</b> (never logged) or was last reported 7 or more days ago. Then the <b>whole</b> list goes out, new ones marked <i>new</i>.</p>`,
  out: `<p>Zero or one mail, <code>log.kind = "gaps"</code>, added to the end of the list.</p>`
},
s_test: {
  lead: "In test mode, nothing reaches a real recipient. The tester sees what would happen.",
  in: `<p>All planned mails, the per-account rows, <code>settings.mode</code> and <code>testTo</code>.</p>`,
  does: `<p>If <code>mode ≠ live</code>, every mail already has <code>to = testTo</code>, no CC, <i>[TEST]</i> in the subject and a line saying who would have received it. <b>testMails()</b> then replaces the list with:</p>
<ol><li>An <b>overview</b>: one row per account (due, Access Admins, who would get a mail now, who was already reminded), plus the lines of the plan. Its log entry holds <b>all</b> planned entries, so the test log behaves like the real one: run it twice and the second overview says 0.</li>
<li>The gap mail, then the first <b>5</b> reminders as samples (log entries empty, so they are not counted twice).</li></ol>`,
  out: `<p>The final <code>ScriptResult</code> back to the flow step <i>Plan</i>:</p>
<pre>{ ok: true, lines: [ … ], mails: [ … ] }</pre>
<p>The flow's loop <i>Mails</i> sends them one by one.</p>`,
  link: ["Mails", "Back to the flow: Mails"]
},
s_helpers: {
  lead: "Small functions that keep the rules about values in one place.",
  in: `<p>Single cell values or dates.</p>`,
  does: `<table><tr><th>Function</th><th>What it does</th></tr>
<tr><td><code>safeKey</code></td><td><code>SM-00012345-OZM</code> → <code>00012345</code>. Removes <code>SM-</code> and the last <code>-ending</code>; keys may themselves contain dashes</td></tr>
<tr><td><code>isoDay</code></td><td>Excel day number or ISO text → <code>yyyy-mm-dd</code>, otherwise <code>""</code></td></tr>
<tr><td><code>moment</code></td><td>Date with time as a number, to find the newest <code>UpdateDate</code></td></tr>
<tr><td><code>daysBetween</code> / <code>addDays</code></td><td>Whole days in UTC, so summer time cannot shift a day</td></tr>
<tr><td><code>isNote</code> / <code>isOmission</code></td><td>Recognise report notes in English and German</td></tr>
<tr><td><code>isTrue</code></td><td>true, wahr, yes, ja, 1</td></tr>
<tr><td><code>escapeHtml</code></td><td>Makes text safe to put into a mail</td></tr></table>`,
  out: `<p>Clean values for the functions above.</p>`
},
s_rules: {
  lead: "Office Scripts are TypeScript, but Excel rewrites some constructs before running them. These rules come from errors seen in the real environment.",
  in: `<p>—</p>`,
  does: `<ul><li>Read the workbook <b>only in main()</b>.</li>
<li>No <code>try…catch</code> outside main().</li>
<li>No own function that takes a function as a parameter.</li>
<li>Keep the name <i>Access Approvals read export</i>. The flow finds the script by it; a new or renamed script is not found.</li>
<li>The first line <code>// VERSION 4</code> says which version is installed. Update it with every change.</li></ul>`,
  out: `<p>A script that runs the same in Excel Online as in the tests.</p>`
}
});


/* ------------------------------------------------------------------ example mails
   Built with the same markup as read-export.ts (TABLE, head, cell, wouldGo). All people and accounts are made up. */
const EX = { team: "social-media-team@example.com", tester: "tester@example.com", gapsTo: "data-owner@example.com" };
const MAIL_TABLE = '<table style="border-collapse:collapse;border-top:1px solid #000;border-bottom:1px solid #000">';
const mHead = (v) => `<th style="text-align:left;vertical-align:bottom;padding:4px 16px 4px 0;border-bottom:1px solid #000">${v}</th>`;
// as in the script: names may wrap, short values (safe, date, number) stay on one line
const mCell = (v, wrap) => `<td style="padding:4px 16px 4px 0;border-top:1px solid #ECEBE4;vertical-align:top${wrap ? "" : ";white-space:nowrap"}">${v}</td>`;
const mTable = (heads, rows) => MAIL_TABLE + "<tr>" + heads.map(mHead).join("") + "</tr>" +
  rows.map((r) => "<tr>" + r.map((v, i) => mCell(v, i === 0 || /\s/.test(v))).join("") + "</tr>").join("") + "</table>";
const DUE_HEADS = ["Account", "Platform", "Safe", "Due", "Days left"];

const MAILS = {
  reminder: {
    label: "Reminder to an Access Admin",
    to: "jane.doe@example.com", cc: EX.team,
    subject: "Please change the password of 3 social media accounts",
    html: `<p>Hello Jane,</p><p>You are an Access Admin of the social media accounts below. The password has to be changed every 180 days. Please change it in CyberArk by the due date.</p>` +
      mTable(DUE_HEADS, [
        ["Instagram Profile Careers", "instagram.com", "SM-00012345-OZM", "2027-01-09", "19"],
        ["LinkedIn Profile Careers", "linkedin.com", "SM-00012345-OZM", "2027-01-09", "19"],
        ["LinkedIn Profile Alex Example", "linkedin.com", "SM-00067890-OZM", "2027-01-15", "25"]]) +
      `<p>If another Access Admin has already changed it, you do not need to do anything. The reminder is repeated about once a week until the change shows in the CyberArk export.</p><p>Questions: ${EX.team}</p>`
  },
  overdue: {
    label: "Reminder with an overdue account",
    to: "max.muster@example.com", cc: EX.team,
    subject: "Overdue: change the password of 2 social media accounts",
    html: `<p>Hello Max,</p><p>You are an Access Admin of the social media accounts below. The password has to be changed every 180 days. Please change it in CyberArk by the due date.</p>` +
      mTable(DUE_HEADS, [
        ["X Profile Newsroom", "x.com", "SM-00045678-OZM", "2026-12-18", "overdue by 3 days"],
        ["Facebook Page Newsroom", "facebook.com", "SM-00045678-OZM", "2027-01-02", "12"]]) +
      `<p>If another Access Admin has already changed it, you do not need to do anything. The reminder is repeated about once a week until the change shows in the CyberArk export.</p><p>Questions: ${EX.team}</p>`
  },
  team: {
    label: "Accounts nobody can be reminded about",
    to: EX.team, cc: "",
    subject: "No Access Admin or no due date: 2 social media accounts",
    html: `<p>Nobody could be reminded about these accounts, because no Access Admin was found in the entitlements export or the due date is missing. Please follow up.</p>` +
      mTable(DUE_HEADS, [
        ["TikTok Profile Events", "tiktok.com", "SM-00011002-OZM", "2027-01-04", "14"],
        ["YouTube Channel Events", "youtube.com", "SM-00011003-OZM", "no date", ""]])
  },
  gaps: {
    label: "Gaps in the data",
    to: EX.gapsTo, cc: "",
    subject: "Social media passwords: 3 gaps in the data, 1 new",
    html: `<p>The password reminders found gaps in the exports. Please clear them up with the social media team; this mail comes again when something new shows up, otherwise about once a week while gaps remain.</p>` +
      `<h3>Accounts without an Access Admin (1)</h3><p>Nobody gets a reminder for these accounts. The entitlement in the last column was not found active in the entitlements export.</p>` +
      mTable(["Account", "Platform", "Safe", "Due", "Looked for", ""], [["TikTok Profile Events", "tiktok.com", "SM-00011002-OZM", "2027-01-04", "00011002_PWADM", "new"]]) +
      `<h3>Accounts without a due date (1)</h3><p>CyberArk has no rotation date for these accounts, so nobody can be reminded in time.</p>` +
      mTable(["Account", "Platform", "Safe", ""], [["YouTube Channel Events", "youtube.com", "SM-00011003-OZM", ""]]) +
      `<h3>Entitlements without a safe in CyberArk (1)</h3><p>These Access Admin rights match no social media safe. One of them may belong to an account above under another name.</p>` +
      mTable(["Entitlement", "Access Admins", ""], [["00011020_PWADM", "2", ""]])
  },
  held: {
    label: "Reminders on hold",
    to: EX.team, cc: "",
    subject: "Password reminders on hold: export missing or not usable",
    html: `<p>No password reminders were sent, because the exports cannot be used:</p><ul><li>The newest Entitlements export is 19 days old: Entitlements log.xlsx.</li></ul><p>Please upload a new export to the exports folder. The reminders then go out by themselves.</p>`
  },
  overview: {
    label: "Test overview (test mode only)", testOnly: true,
    to: EX.tester, cc: "",
    subject: "[TEST] Password reminders: 6 would go out now",
    html: `<p><b>Test: nobody else got a mail.</b> The test looks 60 days ahead.</p><p>Read: CyberArk export.xlsx, Entitlements log.xlsx</p>` +
      `<p>Accounts: 96, with an Access Admin: 91<br>Due within 60 days or overdue: 14<br>Reminder mails now: 5<br>Already reminded in the last 7 days (person and account): 2<br>Gaps in the data: 3, mail now</p>` +
      mTable(["Account", "Safe", "Due", "Access Admins", "Would go to now"], [
        ["X Profile Newsroom", "SM-00045678-OZM", "2026-12-18 (overdue)", "1: max.muster@example.com", "max.muster@example.com"],
        ["Instagram Profile Careers", "SM-00012345-OZM", "2027-01-09", "2: jane.doe@example.com, alex.example@example.com", "jane.doe@example.com; already reminded: alex.example@example.com"],
        ["TikTok Profile Events", "SM-00011002-OZM", "2027-01-04", "none", EX.team + " (team)"]]) +
      `<p>The next mails show what the recipients would see: first the gap mail, then the first 5 reminders.</p>`
  }
};

/** Which example mails belong to which step. */
const STEP_MAILS = {
  Plan: ["reminder", "overdue", "team", "gaps", "held", "overview"],
  Mails: ["reminder", "overdue", "team", "gaps", "held", "overview"],
  Send_reminder: ["reminder", "overdue", "team", "gaps", "held", "overview"],
  s_hold: ["held"], s_mails: ["reminder", "overdue", "team"], s_gaps: ["gaps"], s_test: ["overview", "reminder"],
  s_select: ["reminder", "team"]
};
