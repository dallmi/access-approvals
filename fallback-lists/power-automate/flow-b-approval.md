# Flow B – Approval (pending request → Approvals → AA_Decisions)

When a row in `AA_Requests` is `pending` and no approval has been started for it, the flow finds the roles allowed to approve its request type and platform (`AA_Roles`), collects the approvers' e-mail addresses (`AA_People`), starts an approval in the **Approvals** app (e-mail + Teams), and writes the outcome to `AA_Decisions`.

> **The decision does not reach the source tool.** There is no API connection by design. After every decision, someone must record it in the source tool by hand and then tick **Mirrored in source tool** in `AA_Decisions`. Until the next import shows the new status, the request stays `pending` in `AA_Requests` (the reminder mail marks it "decided in Lists – mirror in source tool").

> **Before you build it**
> - DLP: your organisation's data loss prevention policy may block the **Approvals** connector or its combination with **SharePoint** / **Office 365 Outlook**. You see this when saving the flow.
> - Approvals stores its data in the default environment's Dataverse database. The first approval in a tenant can take a few minutes to set this up; some organisations have disabled it. Test with one request first.
> - Ownership: the flow runs under **your** connections and the approval is sent in your name. Add a colleague as **co-owner** (flow → **Edit** in the Owners panel). If you leave, the flow stops until someone re-creates the connections.
> - Approvers must be users in your own tenant (no guests/externals).

## Build (≈ 45 min)

**Create → Automated cloud flow**, name `AA – Approval`, trigger **SharePoint – When an item is created or modified**, list `AA_Requests`. Rename actions exactly as in **bold**.

### Trigger settings → Trigger conditions (add all three)
```
@equals(triggerOutputs()?['body/status/Value'], 'pending')
```
```
@contains(createArray('', 'notStarted'), coalesce(triggerOutputs()?['body/approvalState/Value'], ''))
```
```
@equals(triggerOutputs()?['body/inLatestImport'], true)
```
The second condition is the loop guard: the flow itself sets `approvalState` to `inProgress` first, so the import flow (or the flow's own update) does not start a second approval for the same request.

### Variables (directly after the trigger)
| Action | Name | Type | Value |
|---|---|---|---|
| **Init ApproverEmails** | `ApproverEmails` | Array | `[]` |
| **Init Outcome** | `Outcome` | String | *(empty)* |
| **Init Responses** | `Responses` | Array | `[]` |

### Steps
1. **SharePoint · Update item** – **Mark in progress**: List `AA_Requests`, Id = trigger `ID`, *Approval flow state Value* = `inProgress`. Leave all other fields empty (empty fields are not changed).
2. **SharePoint · Get items** – **Existing decision**: List `AA_Decisions`, Filter Query
   `ItemKey eq '@{replace(triggerOutputs()?['body/ItemKey'], '''', '''''')}'`, Top Count `1`.
3. **Control · Condition** – **Already decided**: `length(body('Existing_decision')?['value'])` *is greater than* `0`
   - True: **Update item** (`AA_Requests`, Id = trigger `ID`, approvalState `decided`) → **Terminate** (Succeeded).
4. **SharePoint · Get items** – **Get roles**: List `AA_Roles`.
5. **Data Operations · Compose** – **TypeKey**: `concat(';', toLower(replace(coalesce(triggerOutputs()?['body/requestType'], ''), ' ', '')), ';')`
6. **Data Operations · Compose** – **PlatformKey**: `concat(';', toLower(replace(coalesce(triggerOutputs()?['body/platform'], ''), ' ', '')), ';')`
7. **Data Operations · Filter array** – **Allowed roles**: From `body('Get_roles')?['value']`, Edit in advanced mode:
   ```
   @and(or(equals(trim(coalesce(item()?['requestTypes'], '')), '*'), contains(concat(';', toLower(replace(coalesce(item()?['requestTypes'], ''), ' ', '')), ';'), outputs('TypeKey'))), or(equals(trim(coalesce(item()?['platforms'], '')), '*'), contains(concat(';', toLower(replace(coalesce(item()?['platforms'], ''), ' ', '')), ';'), outputs('PlatformKey'))))
   ```
   A role matches if both its `requestTypes` and `platforms` contain the request's value (semicolon-separated, spaces and case ignored) or are `*`. Example: `New access; Removal` matches a request of type `new access`.
8. **SharePoint · Get items** – **Get people**: List `AA_People`.
9. **Control · Apply to each** – **For each role** over `body('Allowed_roles')`:
   1. **Filter array** – **People with role**: From `body('Get_people')?['value']`, advanced mode:
      ```
      @and(not(empty(item()?['email'])), contains(toLower(string(item()?['roles'])), toLower(concat('"', items('For_each_role')?['roleName'], '"'))))
      ```
      (`roles` is a multi-choice column; the expression looks for the quoted role name in its JSON text.)
   2. **Apply to each** – **For each approver** over `body('People_with_role')` → **Variables · Append to array variable** `ApproverEmails` = `toLower(trim(items('For_each_approver')?['email']))`
10. **Data Operations · Compose** – **Approvers**: `union(variables('ApproverEmails'), variables('ApproverEmails'))` (removes duplicates).
11. **Control · Condition** – **No approver**: `length(outputs('Approvers'))` *is equal to* `0`
    - True: **Update item** (approvalState `noApprover`) → **Office 365 Outlook · Send an email (V2)** to `triggerOutputs()?['body/Editor/Email']`, subject `No approver found for @{triggerOutputs()?['body/Title']}`, body: "Check AA_Roles (requestTypes/platforms) and AA_People (roles, e-mail). Set *Approval flow state* back to notStarted to retry." → **Terminate** (Succeeded).
12. **SharePoint · Get items** – **Get required approvals**: List `AA_Settings`, Filter Query `settingKey eq 'requiredApprovals'`, Top Count `1`.
13. **Data Operations · Compose** – **RequiredApprovals**: `int(coalesce(first(body('Get_required_approvals')?['value'])?['settingValue'], '1'))`
14. **Data Operations · Compose** – **Details** (Markdown, shown in the approval):
    ```
    **Account:** @{triggerOutputs()?['body/account']} (@{triggerOutputs()?['body/platform']})
    **Request type:** @{triggerOutputs()?['body/requestType']}
    **Requested for:** @{triggerOutputs()?['body/requestedFor']}
    **Requested by:** @{triggerOutputs()?['body/requestedBy']} on @{triggerOutputs()?['body/requestedAt']}
    **Request ID in source tool:** @{triggerOutputs()?['body/requestId']}
    **Due by:** @{triggerOutputs()?['body/dueBy']}

    Your answer is recorded in the team list only. The decision must also be entered in the source tool.
    This request never contains passwords or credentials – do not reply with any.
    ```
15. **Control · Scope** – **Approval**:
    1. **Control · Condition** – **Two approvals**: `outputs('RequiredApprovals')` *is equal to* `2`
       - True: **Approvals · Start and wait for an approval** – **Approval everyone**: Approval type **Approve/Reject – Everyone must approve**; Title `Access request: @{triggerOutputs()?['body/requestType']} – @{triggerOutputs()?['body/account']} (@{triggerOutputs()?['body/platform']})`; Assigned to `join(outputs('Approvers'), ';')`; Details `outputs('Details')`; Item link `triggerOutputs()?['body/{Link}']`; Item link description `Open the request in AA_Requests`. Action **Settings → Timeout** `P14D`.
         Then **Set variable** `Outcome` = `body('Approval_everyone')?['outcome']` and **Set variable** `Responses` = `body('Approval_everyone')?['responses']`.
       - False: same action – **Approval first**, Approval type **Approve/Reject – First to respond**, same fields and timeout; then set `Outcome` / `Responses` from `body('Approval_first')`.
    2. **Data Operations · Select** – **Responders** (text mode): From `variables('Responses')`, value `item()?['responder']?['displayName']`
    3. **Data Operations · Select** – **ResponderEmails** (text mode): value `item()?['responder']?['email']`
    4. **Data Operations · Select** – **Comments** (text mode): value `concat(item()?['responder']?['displayName'], ': ', coalesce(item()?['comments'], '–'))`
    5. **SharePoint · Create item** – **Record decision**, List `AA_Decisions`:
       - Label: `coalesce(triggerOutputs()?['body/requestId'], triggerOutputs()?['body/Title'])`
       - Item key: `triggerOutputs()?['body/ItemKey']` · Request ID: `triggerOutputs()?['body/requestId']`
       - Decision Value: `if(equals(variables('Outcome'), 'Approve'), 'approved', 'rejected')`
       - Comment: `join(body('Comments'), decodeUriComponent('%0A'))`
       - Decided by: `join(body('Responders'), '; ')` · Decided by (e-mail): `join(body('ResponderEmails'), '; ')`
       - Decided at: `utcNow()` · Mirrored in source tool: `No`
    6. **SharePoint · Update item** – **Mark decided**: `AA_Requests`, Id = trigger `ID`, approvalState `decided`.
    7. **Office 365 Outlook · Send an email (V2)** – **Mirror reminder**: To `join(body('ResponderEmails'), ';')`; Subject `Please record the decision in the source tool: @{triggerOutputs()?['body/Title']}`; Body: outcome, account, request ID, link `triggerOutputs()?['body/{Link}']`, and "After entering it in the source tool, tick *Mirrored in source tool* in AA_Decisions."
16. **Control · Scope** – **Approval not finished** (Settings → *Run after* **Approval**: **has failed**, **has timed out**): **Update item** `AA_Requests`, Id = trigger `ID`, approvalState `timedOut`. (Set it back to `notStarted` by hand to start a new approval.)

## Test (≈ 10 min)
1. Add yourself to `AA_People` with role *Social Media Lead*.
2. In `AA_Requests`, create a test row: ItemKey `req:test:1`, account `@test`, status `pending`, In latest import `Yes`.
3. Within a few minutes an approval arrives (Outlook / Teams → Approvals). Approve it. Check `AA_Decisions` and that *Approval flow state* is `decided`. Delete the test rows afterwards.

## Ready-to-paste prompt for Copilot ("Describe it to design it")
```
Create an automated cloud flow named "AA – Approval". Trigger: SharePoint "When an item is created or modified" on my site, list AA_Requests, with trigger conditions: status equals pending, approvalState is empty or notStarted, inLatestImport is true. First update the item and set approvalState to inProgress. Get items from AA_Decisions where ItemKey equals the trigger item's ItemKey; if one exists, set approvalState to decided and stop. Get all items from AA_Roles and keep only roles whose requestTypes (semicolon-separated, or *) contain the request's requestType and whose platforms (semicolon-separated, or *) contain the request's platform. Get all items from AA_People and collect the e-mail addresses of people whose multi-choice column roles contains one of those role names, without duplicates. If no e-mail was found, set approvalState to noApprover, email the person who last modified the item and stop. Read the setting requiredApprovals from AA_Settings (settingKey eq 'requiredApprovals'). If it is 2, use "Start and wait for an approval" with type "Approve/Reject - Everyone must approve", otherwise "Approve/Reject - First to respond", assigned to the collected e-mails, with the request details and a link to the item, timeout 14 days. Create an item in AA_Decisions with ItemKey, requestId, decision approved or rejected, all comments, decidedBy, decidedByEmail, decidedAt and mirroredInSource = No, then set approvalState of the request to decided and email the responders a reminder to record the decision in the source tool. If the approval fails or times out, set approvalState to timedOut.
```
After Copilot has built it, compare every step and expression with the list above – Copilot often omits the trigger conditions, and without them the flow starts a new approval on every import.

## Honest limits
- **Everyone must approve** means *every* collected approver, not "any two". With three people in matching roles, all three must approve. If exactly two approvals are required from a larger group, that needs a custom loop (not part of this package).
- A flow run lasts at most **30 days**; the approval times out after 14 days and the request is marked `timedOut`.
- If the request is closed in the source tool while the approval is still open, the approval is not withdrawn automatically. Cancel it in the Approvals app (Sent → Cancel).
- The trigger polls; approvals arrive 1–5 minutes after the import.
- Decisions are stored in `AA_Decisions` and in the Approvals history, never in the source tool.
