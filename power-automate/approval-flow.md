# Approval flow (Power Automate) for the HTML tool

Status: draft, 2026-12-08 — not yet tested in the real tenant.

The tool shows everything. Approvers decide in **Teams or Outlook**, through the standard Approvals connector. Who approved is then verified by their Microsoft 365 sign-in, not just a name picked in the tool.

Standard connectors only: SharePoint and Approvals. No premium licence and no HTTP trigger.

## How the hand-off works

```
Tool: "Send to approvers"
   └─ writes events/<time>_<person>_<id>.json   {type: "approval_requested", …}
        └─ OneDrive syncs the file to SharePoint
             └─ Flow: "When a file is created" in events/ → it is approval_requested → Start and wait for an approval
                  └─ approvers respond in Teams/Outlook
                       └─ Flow writes events/<time>_power-automate_<id>.json   {type: "approval_completed", …}
                            └─ OneDrive syncs it back → the tool shows "Approved · Power Automate"
```

**Expect 1–5 minutes** until approvers see the request (sync plus trigger polling). The result shows up in the tool a few minutes after the response.

**Switch it on in the tool:** Settings → *Approvals are decided* → **Via Power Automate**. From then on the tool shows *Send to approvers* instead of its own Approve/Reject buttons. Every approver role needs people **with email addresses** (Settings → People).

## What the tool writes (`approval_requested`)

```json
{
  "id": "k3j9x2ab",
  "type": "approval_requested",
  "at": "2026-12-08T09:12:44.120Z",
  "by": "Lea Brunner",
  "payload": {
    "itemKey": "req:portal:REQ-4108",
    "requestId": "REQ-4108", "account": "@research_head", "platform": "YouTube",
    "requestType": "Rotation", "requestedFor": "Nina Graf", "requestedBy": "Anna Keller",
    "requestedAt": "2026-12-06", "ageDays": 2,
    "approverRoles": ["Social Media Lead", "Platform Admin"],
    "approverEmails": ["anna.keller@example.com", "tom.fischer@example.com"],
    "requiredApprovals": 1,
    "sourceName": "Access request portal"
  }
}
```

The tool has already left out the requester and the person the request is for.

## What the flow must write back (`approval_completed`)

The **file name** must match exactly this pattern, otherwise the tool ignores the file: `YYYY-MM-DDTHH-MM-SS-<digits>Z_power-automate_<letters/digits>.json`

```json
{
  "id": "<8 characters>",
  "type": "approval_completed",
  "at": "<utcNow()>",
  "by": "Power Automate",
  "payload": {
    "itemKey": "<same itemKey as the request>",
    "requestEventId": "<id of the request event>",
    "outcome": "approved",
    "responses": [ { "name": "Marc Weber", "email": "marc.weber@example.com", "response": "Approve", "comments": "OK", "at": "2026-12-08T10:01:00Z" } ]
  }
}
```

## Build it (about 30 minutes)

| # | Action | Settings |
|---|---|---|
| 1 | **SharePoint — When a file is created (properties only)** | Site Address: your site. Library: the library of the shared folder. Folder: `/<Folder>/events` |
| 2 | **SharePoint — Get file content** | File Identifier: `Identifier` from the trigger |
| 3 | **Compose**, rename to `Event` | `json(base64ToString(body('Get_file_content')?['$content']))` — if that fails with "base64", use `json(body('Get_file_content'))` |
| 4 | **Condition** | `outputs('Event')?['type']` is equal to `approval_requested`. **No** branch: nothing (other events end here) |
| 5 | (Yes) **Approvals — Start and wait for an approval** | Approval type: `Approve/Reject - First to respond`, or `Approve/Reject - Everyone must approve` if the tool is set to 2 approvals (see note). Title: `Access request @{outputs('Event')?['payload/requestId']} — @{outputs('Event')?['payload/account']} (@{outputs('Event')?['payload/platform']})`. Assigned to: `join(outputs('Event')?['payload/approverEmails'], ';')`. Details: see block A. Requestor: leave empty |
| 6 | (Yes) **Select**, rename to `Responses` | From: `body('Start_and_wait_for_an_approval')?['responses']`. Map: see block B |
| 7 | (Yes) **Compose**, rename to `Result` | See block C |
| 8 | (Yes) **SharePoint — Create file** | Folder Path: `/<Library>/<Folder>/events`. File Name: `concat(replace(replace(utcNow(), ':', '-'), '.', '-'), '_power-automate_', substring(replace(guid(), '-', ''), 0, 8), '.json')`. File Content: `outputs('Result')` |

**Block A — approval details (Markdown is supported):**

```
**@{outputs('Event')?['payload/requestType']}** for **@{outputs('Event')?['payload/requestedFor']}**
Account: @{outputs('Event')?['payload/account']} · @{outputs('Event')?['payload/platform']}
Requested by @{outputs('Event')?['payload/requestedBy']} on @{outputs('Event')?['payload/requestedAt']}
Source: @{outputs('Event')?['payload/sourceName']}

After approving, the request must still be completed in the source tool.
```

**Block B — map of `Responses`** (text mode):

```json
{
  "name": "@item()?['responder/displayName']",
  "email": "@item()?['responder/email']",
  "response": "@item()?['approverResponse']",
  "comments": "@item()?['comments']",
  "at": "@item()?['responseDate']"
}
```

**Block C — `Result`:**

```json
{
  "id": "@{substring(replace(guid(), '-', ''), 0, 8)}",
  "type": "approval_completed",
  "at": "@{utcNow()}",
  "by": "Power Automate",
  "payload": {
    "itemKey": "@{outputs('Event')?['payload/itemKey']}",
    "requestEventId": "@{outputs('Event')?['id']}",
    "outcome": "@{if(equals(body('Start_and_wait_for_an_approval')?['outcome'], 'Approve'), 'approved', 'rejected')}",
    "responses": @{body('Responses')}
  }
}
```

## Copilot prompt (alternative)

> When a file is created in the SharePoint folder `<Library>/<Folder>/events` on site `<SITE URL>`, get its content and parse it as JSON with `json(base64ToString(body('Get_file_content')?['$content']))`. If the JSON property `type` equals `approval_requested`, start and wait for an approval of type "Approve/Reject - First to respond", assigned to the emails in `payload.approverEmails` joined with semicolons, with a title built from `payload.requestId`, `payload.account` and `payload.platform`. Then create a file in the same events folder named from utcNow() with colons and dots replaced by dashes, followed by `_power-automate_` and 8 characters from a guid, ending in `.json`. Its content is a JSON object with type `approval_completed`, by `Power Automate`, at utcNow(), and a payload with the original `payload.itemKey`, outcome `approved` or `rejected`, and the list of responses (name, email, response, comments, date).

Check block C afterwards. **The file name and the JSON structure must match exactly.**

## Things to know

- **Four-eyes.** Approval type *Everyone must approve* only makes sense when exactly the needed number of approvers is assigned. Simplest: keep *First to respond* in the flow, and use a second flow run or a manual check when two approvals are required. Alternative: choose the approval type with a condition on `payload/requiredApprovals` and assign two named approvers.
- **The flow triggers on every new event file** (notes, assignments, its own results) and ends at step 4 for all but approval requests. That is a few dozen short runs a day, well within normal limits.
- **Waiting time.** *Start and wait for an approval* can wait up to 30 days. After that the run times out and the request shows "Sent to approvers" with no outcome. Send it again from the source tool, or add a reminder.
- **Ownership.** The flow runs under its creator's account. Add a co-owner.
- **Source tool.** The decision must still be completed in the source tool. The next export then shows the request as closed.
- **Test.** Set the tool to *Via Power Automate*, send one test request to yourself, approve it in Teams, and check that `events/…_power-automate_….json` appears and the tool shows the result.

## Variant: the tool stores its data in SharePoint lists

Use this instead of steps 1–8 when the tool is connected to **SharePoint lists** (header shows "SharePoint lists: …"). It is simpler: no file names, and the flow only runs for approval requests. Untested in the real tenant (2026-12-08).

| # | Action | Settings |
|---|---|---|
| 1 | **SharePoint — When an item is created** | Site Address: your site. List Name: `AA_Events`. Trigger settings (… → Settings) → **Trigger conditions**: `@equals(triggerOutputs()?['body/EventType'], 'approval_requested')` |
| 2 | **Compose**, rename to `Event` | `json(triggerOutputs()?['body/Payload'])` — this is the `payload` object, so the expressions below use `outputs('Event')?['requestId']` instead of `outputs('Event')?['payload/requestId']` |
| 3 | **Approvals — Start and wait for an approval** | As step 5 above, with `payload/` removed from every expression |
| 4 | **Select**, rename to `Responses` | As step 6 above (block B) |
| 5 | **Compose**, rename to `Result` | `{ "itemKey": "@{outputs('Event')?['itemKey']}", "requestEventId": "@{triggerOutputs()?['body/Title']}", "outcome": "@{if(equals(body('Start_and_wait_for_an_approval')?['outcome'], 'Approve'), 'approved', 'rejected')}", "responses": @{body('Responses')} }` |
| 6 | **SharePoint — Create item** | List Name: `AA_Events`. Title: `@{substring(replace(guid(), '-', ''), 0, 8)}`. EventType: `approval_completed`. ItemKey: `@{outputs('Event')?['itemKey']}`. EventAt: `@{utcNow()}`. EventBy: `Power Automate`. Payload: `@{string(outputs('Result'))}` |

The tool picks the result up within 15 seconds. In the Activity view it shows *Power Automate* and, below it, the account the flow runs under.

