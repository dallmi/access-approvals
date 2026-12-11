# Automation check: SharePoint lists and Power Automate by script

Status: run in the real environment on 2026-12-09. Results below.

## Results in the real environment (2026-12-09)

**Proven: lists L1, flows F2.** Flows can be created from a definition file without IT and without a premium licence; lists can be created by console script.

| Rung | Result |
|---|---|
| L1 console script | works: list, text column, item, read, update. The user is site collection admin of the team site |
| L2 site script | failed with HTTP 400; cause not found. Not needed while L1 works |
| L3 / F4 headless | open, not tried: PowerShell runs unsigned local scripts (RemoteSigned, FullLanguage), Azure CLI and PowerShell 7 are installed, sign-in, Graph and the PowerShell Gallery answer. Needs an app registration, or a check whether the installed Azure CLI may sign in |
| F1a paste actions | works (designer copies actions as JSON) |
| F1b package import | works; the patched package pre-selects *Create as new* in this tenant |
| F1c solutions | available: Solutions, New solution, Import solution, Connect to Git |
| **F2 flow factory** | **works**: *Power Automate Management -> Create Flow* is a standard connector, not blocked; a flow created from `flows/probe-minimal.json` |
| F3 Dataverse Web API | not tried; the environment has Dataverse (Web API endpoint shown under Developer resources) |

Also found:
- The selected environment is a dedicated maker environment, not the tenant's default (`Default-` is not in its id). Two more environments of the team allow creating flows (a DEV and a PROD one).
- SharePoint lists offer **Workflows** (templates, build from scratch, AI workflows) and built-in **Approvals**.
- The team site allows data up to *Internal* only.
- **The team site is under a retention policy.** Lists and libraries there cannot be deleted by anyone on the site, site collection admins included ("Liste kann nicht geloescht werden, waehrend sie in einem In-Situ-Speicher oder einer Aufbewahrungsrichtlinie ist"); this also caused the HTTP 500 of the recycle step. Items and files can be deleted; SharePoint keeps a copy. Consequence: **never run the SharePoint write test on that site again**, and create the tool's lists there once, with their final names. The leftover probe list stays (empty, harmless).
- Three write-test steps failed and are fixed or explained: the choice column (wrong content type sent by the probe, fixed), moving the list to the recycle bin (HTTP 500, the probe now says which list to delete by hand), the site script (see L2).

## Flow factory with connections (works, 2026-12-09)

The four flows of the Approval Desk (two identity stamps, approval, reminder) were created with it in the real environment on 2026-12-09; see `power-automate/FLOWS-AUS-DER-FABRIK.md`.

The factory creates flows **with connections** from a definition file, without any manual step in the created flow. Proven with `flows/COPY-3-connection-test-v5.txt` (one action of *Power Automate Management*).

How the factory "ZZ Flow factory" is built (manual trigger with a text input `definitionJson`, then):

| # | Action (German UI) | Setting |
|---|---|---|
| 1 | *Power Automate Management -> Meine Verbindungen auflisten* | Umgebung: the maker environment |
| 2 | *Datenvorgang -> Array filtern* | Von: `body/value` of step 1; condition in advanced mode: `flows/COPY-7-filter-one-per-connector-v2.txt` (keeps the connectors the definition names, and of several connections of one connector only the first; compares the connector id including its closing quote, because `shared_office365` is the start of `shared_office365users`) |
| 3 | *Datenvorgang -> Auswaehlen* | Von: **Body of step 2** (not the list of step 1); Zuordnen in text mode, via fx: `flows/COPY-6-select-map.txt` |
| 4 | *Power Automate Management -> Flow erstellen* | Anzeigename: expression `flows/COPY-8-display-name.txt` (the name from the definition; a fixed text there gave every created flow the same name, found 2026-12-11), Flussdefinition: `json(triggerBody()['text'])?['definition']`, Flowstatus: Stopped, Umgebung; Erweiterte Parameter -> `Flow/properties/connectionReferences`: whole-array mode, *Ausgabe* of step 3 |

What a definition file must contain (learned from the errors on the way):
- `connectionReferences` as a **list** of `{"id": "/providers/Microsoft.PowerApps/apis/<connector>", "source": "Embedded"}`; the factory adds the user's own connection for each connector. The user needs one existing connection per connector used.
- Each connector action: `"type": "OpenApiConnection"` (`OpenApiConnectionWebhook` for actions that wait for a reply, e.g. *Start and wait for an approval*), `host` with `connectionReferenceName` (and `connectionName`) equal to the connector name, `operationId`, `apiId`; **no** `authentication` property.
- Several connections of one connector: the filter keeps the first one listed (the user had two SharePoint connections).
- Libraries by **id**, not by name: with the displayed name the factory reported *List not found*.

Lessons for the next guided run: the portal is in German, so the steps need the German labels; pasting a report into the console window answered later questions (the run now drops such input); the address bar shows sharing links and the Web API endpoint, which the run now accepts. Repeat a single step with `--redo dataverse` (or `local`, `sharepoint`, `package`, `factory`, a question id like `M5`).

**Question:** If the team has to work with Power Automate, how much of it can be created by script, and how much has to be clicked together by hand? The same question applies to SharePoint lists.

The check does not assume an answer. It walks up a ladder, one rung per route, and records the highest rung that works. Each rung is a separate, small test. Everything is read-only unless you start a write test, and every write test cleans up after itself.

## Quick start: the guided run

In the Anaconda Prompt (the path works from any folder; dragging the file into the window types it for you):

```
python "<install folder>\diagnostics\automation\scripts\run_automation_check.py"
```

It does steps 1 to 6 below in order: it opens the pages in Edge, puts each probe on the clipboard (you only press F12, Ctrl+V, Enter in the console), reads the report back from the clipboard, asks the portal questions, and writes **one result file**, `_diagnostics\automation-results-<date>.md`. That file holds no addresses or names; send it back or paste it into the chat.

- The team site's address (and the Dataverse address, if there is one) is asked once and kept only on this machine, in `_diagnostics\automation.local.json`. It never goes into the repository, the installer or a report.
- Progress is saved after every step. Stop with Ctrl+C at any time; the next run continues where it stopped.
- The write tests run automatically. They only create objects named `ZZ_AutomationProbe_*` / `ZZ Automation probe *` and remove them again.

> **Never use a real or production flow for this check.** The guided run has you create a throwaway flow, `ZZ Automation scratch`, at the start. Every step that opens, exports or imports a flow uses that one. An exported package imported with *Update* instead of *Create as new* would overwrite the flow it came from; the package script therefore pre-selects *Create as new*, and the guided run refuses packages that are not the throwaway flow.

The sections below describe the same steps for running them by hand.

## The ladder

### SharePoint lists

| Rung | Route | Repeatable? | Needs | Tested by |
|---|---|---|---|---|
| L0 | Click lists together, or create from Excel / from an existing list | no | nothing | M6 |
| L1 | **Console script**: SharePoint REST with your own browser session (like `fallback-lists/provision-lists.js`) | yes, re-run is safe | Edit rights on the site, F12 not blocked | `sharepoint-probe.js` + `writeTest()` |
| L2 | **Site script**: lists described as JSON and applied in one call; schemas of existing lists can be exported as JSON | yes, declarative | Site owner | `sharepoint-probe.js` + `siteScriptTest()` |
| L3 | **Headless**: PnP PowerShell, Microsoft Graph or CLI for Microsoft 365 from a script or a pipeline | yes, no browser | Modules or CLIs installed, endpoints reachable, **an app registration in Entra ID** (IT) | `scripts/local_tooling_check.py` |

### Power Automate

| Rung | Route | Repeatable? | Needs | Tested by |
|---|---|---|---|---|
| F0 | Build the flow by hand from a written guide (today's `power-automate/*.md`) | no | a licence for standard connectors | - |
| F1a | **Paste actions**: copy an action in the designer, edit the text, paste it back | partly | the designer's clipboard holds JSON | M3 |
| F1b | **Import a package**: export one own flow once, swap its definition with `scripts/patch_flow_package.py`, import it as new | yes, one file per flow | Import Package (Legacy) not switched off | M1 |
| F1c | **Import a solution** (several flows at once, with connection references) | yes | Dataverse in the environment, Solutions visible | M2 |
| F2 | **Flow factory**: one hand-built flow with the *Power Automate Management* connector (a standard connector) creates other flows from a definition JSON. Can later be triggered by a file in the synced folder | yes, fully from files | connector allowed by DLP, action *Create Flow* accepts a definition | M4 + factory test |
| F3 | **Dataverse Web API from the console**: create flows as records of the table *workflow* (category 5), the route Microsoft documents | yes | Dataverse in the environment, a maker role | `dataverse-probe.js` + `writeTest()` |
| F4 | **Headless**: Power Platform CLI (`pac`) or Dataverse SDK from a script or a pipeline | yes, no browser | tools reachable or installed, **an app registration** (IT) | `scripts/local_tooling_check.py` |

**Not used:** the API at `api.flow.microsoft.com`. Microsoft says it is not supported ("Work with cloud flows using code", FAQ). It is also only reachable with a sign-in token taken from the portal, which this check never reads. The local check only tests whether the address is reachable.

## Run order (about 30 minutes)

Do the steps in order; each one says what the next one needs.

### 1. Local tooling (2 min)

```
python diagnostics\automation\scripts\local_tooling_check.py
```

Shows: Python packages, PowerShell version, language mode and execution policy, installed modules (PnP, Graph, Power Apps) and CLIs (`pac`, `az`, `m365`), and whether Microsoft's sign-in, Graph, Dataverse and the package sources answer. Saves `_diagnostics\automation-local-<date>.json`.

Read it like this:
- `language mode: ConstrainedLanguage` or execution policy `Restricted`/`AllSigned`: own PowerShell scripts will not run, so L3/F4 are closed even with the modules installed.
- `TLS: certificate not trusted`: the network answered, but Python does not trust the company's certificate. Python tools would need it configured.
- All reachable and modules present: L3/F4 depend only on an app registration. That is a request to IT, so write it down as an option, not a result.

### 2. SharePoint probe (5 min)

On the team's SharePoint site: F12 -> Console -> paste `sharepoint-probe.js` -> Enter. If F12 does not open, write that down: L1 and L2 are then closed (manual check M7).

Then, if the read-only part shows `May create lists: PASS`:

```
await AAProbe.writeTest()        // L1: list, two columns, item, update; then the list goes to the recycle bin
await AAProbe.siteScriptTest()   // L2: the same as a site script (needs site owner)
copy(AAProbe.report())           // report to the clipboard
```

### 3. Manual checks in the portals (10 min)

First create the throwaway flow: **Create -> Instant cloud flow**, name `ZZ Automation scratch`, trigger *Manually trigger a flow*, one step *Compose* with the input `probe`, **Save**. M1, M3 and M4 use only this flow.

| # | Where | What to do | Note down |
|---|---|---|---|
| M1 | make.powerautomate.com -> My flows | Is there **Import -> Import Package (Legacy)**? | visible yes / no |
| M2 | make.powerautomate.com -> Solutions | Is **Solutions** in the menu? May you create a solution (**+ New solution**)? Is **Import solution** there? | yes / no per item |
| M3 | `ZZ Automation scratch` in the designer | Right-click *Compose* -> **Copy action**, paste into Notepad | is it JSON text? (yes/no) |
| M4 | `ZZ Automation scratch` in the designer | Add an action, search **Power Automate Management**. Is it offered? Add **Create Flow**: is there a field for the flow definition? Leave **without saving** | offered / blocked by policy (error text) / definition field yes/no |
| M5 | make.powerautomate.com -> gear -> **Session details** | Is there an **Instance url**? Which environment is selected (default or another)? | instance url yes/no (do not write the address down); default yes/no |
| M6 | SharePoint list -> **Integrate -> Power Automate** | Is creating a flow from the list offered? Only look, cancel | yes / no |
| M7 | Edge | Does F12 open the developer tools? May you paste into the console? | yes / no |

### 4. Package import with our own definition (F1b, 5 min, only if M1 worked)

Export **`ZZ Automation scratch`** (never a real flow): My flows -> ... -> Export -> Package (.zip). Then:

```
python diagnostics\automation\scripts\patch_flow_package.py <exported>.zip diagnostics\automation\flows\probe-minimal.json probe.zip
```

Import `probe.zip` and make sure IMPORT SETUP says **Create as new**, never *Update*. Does the flow "ZZ Automation probe - minimal" appear, and can it be turned on and run? Delete it and the scratch flow afterwards.

### 5. Flow factory (F2, 10 min, only if M4 offers the connector)

Build this one flow by hand. It is the only one that would ever have to be clicked together:

1. **Instant cloud flow**, trigger *Manually trigger a flow*, one text input `definitionJson`.
2. Action **Power Automate Management -> Create Flow**:
   - Environment: the current one (pick it from the list).
   - Flow Display Name: `ZZ Automation probe - factory`
   - Flow Definition: expression `json(triggerBody()['text'])?['definition']`
   - Flow State: `Stopped`
3. Save, run it, and paste the content of `flows/probe-minimal.json` as `definitionJson`.

Pass: a second flow "ZZ Automation probe - factory" appears in My flows and can be turned on. Delete both afterwards (or keep the factory if the result is good).

Second step, only if the first passed: the same with `flows/probe-sharepoint.json`. First add **List My Connections** and put the name of your SharePoint connection in place of `__SHAREPOINT_CONNECTION__`, and the site address in place of `__SITE_URL__` (with `replace()` in the expression, or by hand in the text). Pass: the created flow runs and lists the site's lists. This shows that flows with real connectors can be created from files too.

### 6. Dataverse probe (F3, 5 min, only if M5 shows an instance url)

Open the instance url in Edge, F12 -> Console -> paste `dataverse-probe.js`. Then:

```
await AAFlowProbe.writeTest()    // creates a draft flow, turns it on and off, deletes it
copy(AAFlowProbe.report())
```

## What the results mean for the Approval Desk

| Highest rung | What it means |
|---|---|
| F0 only | Every flow is clicked together from a guide. Keep the number of flows small (approval, reminder, identity stamp) and the guides exact |
| F1b | Flows travel as files. The repository can hold the definitions; the installer or a short step creates the package. One import per flow and environment |
| F2 | **The best case without IT:** one flow is built by hand, every other flow comes from a file. With a trigger on a folder (`flow-definitions/`) the tool could deliver its own flows through the synced folder |
| F3 | Like F2, but through the documented API and with solutions. Needs Dataverse; flows are solution-aware and can move between environments |
| F4 | Full automation, also from a pipeline. Needs an app registration, i.e. an IT request with a reason |

For lists the same holds: **L1 is enough** for the Approval Desk (`fallback-lists/provision-lists.js` already does it); L2 makes the setup declarative and re-applyable.

## Privacy

- No tokens, passwords or secrets are read, stored or sent, by any part of the check.
- Reports hold yes/no, counts, versions and HTTP status codes. No names, e-mail addresses, host names, tenant or environment ids. Check the copied report before sending it anywhere anyway.
- Write tests create objects named `ZZ_AutomationProbe_*` / `ZZ Automation probe *` and remove them at the end. If a test stops halfway, the read-only part reports leftovers.
