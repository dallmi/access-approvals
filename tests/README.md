# Tests

Browser tests with Playwright (Chromium). They print what they check; `ERRORS: none` at the end means no script errors in the page.

```bash
cd tests
npm install
npx playwright install chromium   # once
npm test
```

| File | What it checks |
|---|---|
| `diagnostic.test.js` | Diagnostic page: checks, folder test, sync test, conflict detection, report |
| `diagnostic-folder.test.js` | Diagnostic page: export analysis of the sample files |
| `app.test.js` | Tool in demo mode and in folder mode (two tabs as two team members) |
| `flow.test.js` | Power Automate mode: sending to approvers, reading a flow result file |
| `lists.test.js` | SharePoint lists mode against `sp-mock.js` |
| `nav.js` | Helper for the browser tests: go to a page, through *More* when it is not a main entry, closing an open panel first |
| `home.test.js` | Home screen and sign-in recognition (assert-based): the queue of the chosen person, one Approve and one Reject per request, reject needs a reason, undo before the write, one status per request, search (Ctrl K), team block for admins, the rotation overview (presets and folded filters, dots, last reminder, next step, the record in the panel with arrow keys, notes, the password before, exports), the audit report, set-up, the More menu, escalation in the record, a reminder by hand (form with the people picker, several accounts at once), a rotation-only workspace, a shrunken export, 390 px; in folder mode a browser is recognised by the sign-in on its own files, a new browser writes one `sign_in_check` marker, and after a restart the person is known at once |
| `stamps.test.js` | FolderStore reads `stamps/` (event and import stamps, `_bootstrap.json`) |
| `identity.test.js` | Verified status (assert-based): a decision awaits its stamp, counts once stamped, "Name ≠ sign-in" attributes it to the signed-in person, a changed file does not count; badges in Activity; Settings › Workflows read-only for a non-admin, a new version with diff for the admin, "Who could approve?" |
| `mcp-folder.test.js` | Same folder, same answer: a demo folder built with Node (`mcp/`), an agent comment written by the desk and stamped, then opened in the browser's folder mode. The comment shows there as written by the agent, not awaiting confirmation, and every request's counted approvals equal the desk's |
| `automation-probe.test.js` | Automation check: SharePoint and Dataverse console probes against local stand-ins, read-only part and write tests |
| `test_patch_flow_package.py` | Automation check: definition swapped into an exported flow package. Run with `python3 tests/test_patch_flow_package.py` |
| `test_run_automation_check.py` | Automation check: the guided run with scripted answers (resume, addresses kept out of the result, throwaway-flow guard). Run with `python3 tests/test_run_automation_check.py` |
| `test_flow_definitions.py` | Flow definitions for the factory: generator up to date, rules the real factory enforced, every referenced action exists, folder addresses, `prepare_flows.py` end to end. Run with `python3 tests/test_flow_definitions.py` |
| `core/export-script.test.mjs` | Office Script that reads an export in a flow (`power-automate/office-scripts/read-export.ts`), outside Excel: counts, footer notes, incomplete files. Runs with `npm run test:core` |
| `core/flowlog.test.mjs` | The send log of the reminder flows read by the tool: mails become reminders of the imported accounts (by safe and account, else by a safe with one account), the gap mail does not, test runs only on request and marked, unknown accounts named. Runs with `npm run test:core` |
| `test_rotation_exports.py` | Password reminders from the exports folder, end to end: the filled flow definition in a simulator (`flow_simulator.py`) with the real Office Script; recipients, weekly rhythm, send log, holds, test mode (overview per account), the mail about gaps in the data (new gaps at once, old ones weekly). Run with `python3 tests/test_rotation_exports.py` |
| `test_make_directory.py` | People-directory CSV from the HR parquet: latest month, `--month`, leading zeros, rows without e-mail, refuses an output path inside the repository. Run with `python3 tests/test_make_directory.py` |
| `test_write_bootstrap.py` | First admins file: form the tool reads, folder check, never overwrites. Run with `python3 tests/test_write_bootstrap.py` |
| `test_installer.py` | Copy-paste installer: up to date, pure ASCII, writes every file byte for byte, leaves tool data alone. Run with `python3 tests/test_installer.py` |

**Stand-ins.** The shared folder is simulated with the browser's private file storage (OPFS). SharePoint is simulated by `sp-mock.js`, a small local server that implements only the REST endpoints the tool uses, with the same rules: write token on every POST, list item type in `__metadata`, paging. Neither replaces a test in the real environment.

The lists test prints a few `Failed to load resource` lines on purpose: 404 while the lists do not exist yet, 403 for the deliberately expired write token.

Screenshots go to `tests/output/` (not committed).
