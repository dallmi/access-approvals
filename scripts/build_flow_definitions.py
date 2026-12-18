"""Write the flow definitions in power-automate/definitions/ for the flow factory.

The definitions follow the build tables in power-automate/identity-stamp-flow.md,
approval-flow.md, reminder-flow.md and rotation-reminder-flow.md. They hold the placeholders
__SITE_URL__, __LIBRARY__ and __FOLDER__; power-automate/scripts/prepare_flows.py fills them on
the work machine, so no address of the tenant is in the repository. Every mail holds __LABEL_ID__
(the sensitivity label). The throwaway test-mail flow (power-automate/TEST-ERINNERUNG.md) holds
__TEST_TO__ and __STOP_AT__ instead of the SharePoint placeholders.

Rules for definitions the factory accepts (learned in the real environment, 2026-12-09):
connector actions are OpenApiConnection (OpenApiConnectionWebhook for actions that
wait, such as approvals) with host.connectionReferenceName, no "authentication"
property; connectionReferences is a list of {id, source}; the library is given by id.

Run: python3 scripts/build_flow_definitions.py           write the files
     python3 scripts/build_flow_definitions.py --check   exit 1 if they are outdated
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "power-automate" / "definitions"

API = "/providers/Microsoft.PowerApps/apis/"
SCHEMA = "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#"
ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789"
# Mails sent from Power Platform must carry a sensitivity label, or an Exchange transport rule
# rejects them after the run succeeded (550 5.7.1, seen 2026-12-11). The label id is the tenant's,
# so it stays a placeholder that prepare_flows.py fills on the work machine.
SENSITIVITY = "__LABEL_ID__"
# Optional sender of the rotation mails ("From (Send as)"), e.g. a shared mailbox. The address is
# the team's, so it is a placeholder too; prepare_flows.py drops the field when no sender is set.
SENDER = "__SEND_FROM__"

# Tables from "Create HTML table" come without any styling, so the columns run together in
# Outlook. Design system for tables: black rule above, below the header and at the bottom,
# no vertical lines; light Pastel I lines between rows.
TABLE_STYLE = {"<table>": "border-collapse:collapse;border-top:1px solid #000;border-bottom:1px solid #000",
               "<th>": "text-align:left;vertical-align:bottom;padding:4px 16px 4px 0;border-bottom:1px solid #000",
               "<td>": "padding:4px 16px 4px 0;border-top:1px solid #ECEBE4;white-space:nowrap;vertical-align:top"}


def styled_table(action):
    """@{body('<action>')} of a Create HTML table action, with inline styles (Outlook ignores classes)."""
    expr = f"body('{action}')"
    for tag, css in TABLE_STYLE.items():
        expr = f"replace({expr}, '{tag}', '{tag[:-1]} style=\"{css}\">')"
    return "@{" + expr + "}"


def send_mail(to, subject, body, run_after, cc=None, sender=SENDER):
    """Outlook Send an email (V2). Every table in the body is styled. Importance is set because the
    connector sends with Low importance when it is left out (seen 2026-12-11); the sensitivity
    label because unlabelled mails are rejected. sender=None: always from the connection's own mailbox."""
    body = re.sub(r"@\{body\('((?:Table_|Group_table)[A-Za-z_]*)'\)\}", lambda m: styled_table(m.group(1)), body)
    params = {"emailMessage/To": to, "emailMessage/Subject": subject, "emailMessage/Body": body,
              "emailMessage/Importance": "Normal", "emailMessage/Sensitivity": SENSITIVITY}
    if sender is not None:
        params["emailMessage/From"] = sender
    if cc is not None:
        params["emailMessage/Cc"] = cc
    return conn("shared_office365", "SendEmailV2", params, run_after)


def conn(api, operation, parameters, run_after=None, kind="OpenApiConnection"):
    """kind: OpenApiConnectionWebhook for operations that wait for a callback (the factory
    refused StartAndWaitForAnApproval as OpenApiConnection, 2026-12-09)."""
    return {"type": kind,
            "inputs": {"host": {"connectionReferenceName": api, "connectionName": api,
                                "operationId": operation, "apiId": API + api},
                       "parameters": parameters},
            "runAfter": run_after or {}}


def after(name):
    return {name: ["Succeeded"]}


def compose(inputs, run_after):
    return {"type": "Compose", "inputs": inputs, "runAfter": run_after}


def condition(expression, yes, no, run_after):
    return {"type": "If", "expression": expression,
            "actions": yes, "else": {"actions": no}, "runAfter": run_after}


def sp_file_trigger(operation, folder):
    return {"type": "OpenApiConnection",
            "recurrence": {"interval": 1, "frequency": "Minute"},
            "splitOn": "@triggerOutputs()?['body/value']",
            "inputs": {"host": {"connectionReferenceName": "shared_sharepointonline",
                                "connectionName": "shared_sharepointonline",
                                "operationId": operation, "apiId": API + "shared_sharepointonline"},
                       "parameters": {"dataset": "__SITE_URL__", "table": "__LIBRARY__",
                                      "folderPath": "__FOLDER__/" + folder}}}


def read_json_file(action, file_id_expr, run_after):
    """Get file content (always as binary) and parse it: two actions."""
    return {
        action: conn("shared_sharepointonline", "GetFileContent",
                     {"dataset": "__SITE_URL__", "id": file_id_expr, "inferContentType": False}, run_after),
    }


def parsed(action):
    return f"@json(base64ToString(body('{action}')?['$content']))"


def definition(triggers, actions):
    return {"$schema": SCHEMA, "contentVersion": "1.0.0.0",
            "parameters": {"$connections": {"defaultValue": {}, "type": "Object"},
                           "$authentication": {"defaultValue": {}, "type": "SecureObject"}},
            "triggers": triggers, "actions": actions}


def flow(name, apis, triggers, actions):
    return {"displayName": name,
            "connectionReferences": [{"id": API + a, "source": "Embedded"} for a in apis],
            "definition": definition(triggers, actions)}


# ------------------------------------------------------------------ identity stamp (events/ and imports/)
def identity_stamp(kind):
    folder, key, prefix = ("events", "event", "") if kind == "events" else ("imports", "import", "import-")
    T = "triggerOutputs()?['body/{0}']".format
    eid = "string(outputs('Event')?['id'])"
    stamp_name = f"concat('{prefix}', {eid}, '.json')"
    base = {
        "eventId": f"@{{{eid}}}",
        "fileName": "@{" + T("{FilenameWithExtension}") + "}",
        "itemId": "@{" + T("ID") + "}",
        "createdBy": "@{toLower(" + T("Author/Email") + ")}",
        "modifiedBy": "@{toLower(" + T("Editor/Email") + ")}",
        "created": "@{" + T("Created") + "}",
        "modified": "@{" + T("Modified") + "}",
        "versionLabel": "@{" + T("{VersionNumber}") + "}",
        "stampedAt": "@{utcNow()}",
    }
    stamp = dict(base, **{key: "@outputs('Event')"})
    update = ("@setProperty(setProperty(setProperty(setProperty(setProperty(outputs('Old'), "
              "'modifiedBy', toLower(" + T("Editor/Email") + ")), "
              "'modified', " + T("Modified") + "), "
              "'versionLabel', string(" + T("{VersionNumber}") + ")), "
              "'stampedAt', utcNow()), "
              "'replaced', or(equals(outputs('Old')?['replaced'], true), "
              "not(equals(string(outputs('Old')?['itemId']), string(" + T("ID") + ")))))")

    def create(name, content, run_after):
        return {name: conn("shared_sharepointonline", "CreateFile",
                           {"dataset": "__SITE_URL__", "folderPath": "__FOLDER__/stamps",
                            "name": "@" + stamp_name, "body": f"@string(outputs('{content}'))"}, run_after)}

    stamp_exists = {
        "Get_stamp_content": conn("shared_sharepointonline", "GetFileContent",
                                  {"dataset": "__SITE_URL__", "id": "@first(body('Find_stamp')?['value'])?['{Identifier}']",
                                   "inferContentType": False}),
        "Old": compose(parsed("Get_stamp_content"), after("Get_stamp_content")),
        "Same_file": condition(
            {"and": [{"equals": ["@outputs('Old')?['fileName']", "@" + T("{FilenameWithExtension}")]}]},
            {"StampUpdate": compose(update, {}),
             "Update_stamp": conn("shared_sharepointonline", "UpdateFile",
                                  {"dataset": "__SITE_URL__", "id": "@first(body('Find_stamp')?['value'])?['{Identifier}']",
                                   "body": "@string(outputs('StampUpdate'))"}, after("StampUpdate"))},
            {},  # another file carries this id: write nothing, the tool shows the copy
            after("Old")),
    }
    new_stamp = {
        "Untouched": condition(
            {"and": [{"equals": ["@string(" + T("{VersionNumber}") + ")", "1.0"]},
                     {"equals": ["@toLower(" + T("Editor/Email") + ")", "@toLower(" + T("Author/Email") + ")"]}]},
            create("Create_stamp", "Stamp", {}),
            create("Create_stamp_without_content", "StampNoBody", {}),
            {}),
    }
    valid = {
        "Stamp": compose(stamp, {}),
        "StampNoBody": compose(base, after("Stamp")),
        "Find_stamp": conn("shared_sharepointonline", "GetFileItems",
                           {"dataset": "__SITE_URL__", "table": "__LIBRARY__",
                            "$filter": "FileLeafRef eq '@{" + stamp_name + "}'",
                            "folderPath": "__FOLDER__/stamps", "$top": 1}, after("StampNoBody")),
        "Stamp_exists": condition({"and": [{"greater": ["@length(body('Find_stamp')?['value'])", 0]}]},
                                  stamp_exists, new_stamp, after("Find_stamp")),
    }
    actions = {}
    actions.update(read_json_file("Get_file_content", "@" + T("{Identifier}"), {}))
    actions["Event"] = compose(parsed("Get_file_content"), after("Get_file_content"))
    actions["IdChars"] = {"type": "Query", "runAfter": after("Event"),
                          "inputs": {"from": f"@range(0, length({eid}))",
                                     "where": f"@contains('{ID_CHARS}', substring({eid}, item(), 1))"}}
    actions["Valid_id"] = condition(
        {"and": [{"not": {"equals": [f"@{eid}", ""]}},
                 {"equals": ["@length(body('IdChars'))", f"@length({eid})"]}]},
        valid, {}, after("IdChars"))
    name = "Approval Desk - identity stamp " + kind
    return flow(name, ["shared_sharepointonline"],
                {"When_a_file_is_created_or_modified": sp_file_trigger("GetOnUpdatedFileItems", folder)}, actions)


# ------------------------------------------------------------------ approval in Teams/Outlook
def approval():
    P = "outputs('Event')?['payload']?['{0}']".format
    details = ("**@{" + P("requestType") + "}** for **@{" + P("requestedFor") + "}**\n\n"
               "Account: @{" + P("account") + "} - @{" + P("platform") + "}\n\n"
               "Requested by @{" + P("requestedBy") + "} on @{" + P("requestedAt") + "}\n\n"
               "Source: @{" + P("sourceName") + "}\n\n"
               "After approving, the request must still be completed in the source tool.")
    result = {
        "id": "@{substring(replace(guid(), '-', ''), 0, 8)}",
        "type": "approval_completed",
        "at": "@{utcNow()}",
        "by": "Power Automate",
        "payload": {
            "itemKey": "@{" + P("itemKey") + "}",
            "requestEventId": "@{outputs('Event')?['id']}",
            "outcome": "@{if(equals(body('Start_and_wait_for_an_approval')?['outcome'], 'Approve'), 'approved', 'rejected')}",
            "responses": "@body('Responses')",
        },
    }
    request = {
        "Start_and_wait_for_an_approval": conn("shared_approvals", "StartAndWaitForAnApproval", {
            "approvalType": "Basic",
            "WebhookApprovalCreationInput/title": "Access request @{" + P("requestId") + "} - @{" + P("account") + "} (@{" + P("platform") + "})",
            "WebhookApprovalCreationInput/assignedTo": "@{join(" + P("approverEmails") + ", ';')}",
            "WebhookApprovalCreationInput/details": details,
            "WebhookApprovalCreationInput/enableNotifications": True,
            "WebhookApprovalCreationInput/enableReassignment": True,
        }, kind="OpenApiConnectionWebhook"),
        "Responses": {"type": "Select", "runAfter": after("Start_and_wait_for_an_approval"),
                      "inputs": {"from": "@body('Start_and_wait_for_an_approval')?['responses']",
                                 "select": {"name": "@item()?['responder']?['displayName']",
                                            "email": "@item()?['responder']?['email']",
                                            "response": "@item()?['approverResponse']",
                                            "comments": "@item()?['comments']",
                                            "at": "@item()?['responseDate']"}}},
        "Result": compose(result, after("Responses")),
        "Create_result_file": conn("shared_sharepointonline", "CreateFile", {
            "dataset": "__SITE_URL__", "folderPath": "__FOLDER__/events",
            "name": "@{concat(replace(replace(utcNow(), ':', '-'), '.', '-'), '_power-automate_', substring(replace(guid(), '-', ''), 0, 8), '.json')}",
            "body": "@string(outputs('Result'))"}, after("Result")),
    }
    actions = {}
    actions.update(read_json_file("Get_file_content", "@triggerOutputs()?['body/{Identifier}']", {}))
    actions["Event"] = compose(parsed("Get_file_content"), after("Get_file_content"))
    actions["Is_approval_request"] = condition(
        {"and": [{"equals": ["@outputs('Event')?['type']", "approval_requested"]}]}, request, {}, after("Event"))
    return flow("Approval Desk - approval in Teams and Outlook", ["shared_sharepointonline", "shared_approvals"],
                {"When_a_file_is_created": sp_file_trigger("GetOnNewFileItems", "events")}, actions)


# ------------------------------------------------------------------ weekday reminder
def reminder():
    days_left = ("@if(empty(item()?['nextDue']), 9999, div(sub(ticks(item()?['nextDue']), "
                 "ticks(outputs('Today'))), 864000000000))")
    body = ("<p>Good morning - this is what needs attention in Access Approvals.</p>"
            "<h3>Rotations due within 7 days or overdue</h3>@{body('Table_rotations')}"
            "<h3>Approvals open for 7 days or more</h3>@{body('Table_requests')}"
            "<h3>Access expiring within 14 days</h3>@{body('Table_access')}"
            "<p style=\"color:#7A7870\">Data as of @{outputs('Digest')?['generatedAt']} "
            "(last change by @{outputs('Digest')?['generatedBy']}). If this date is old, import fresh exports in the tool.</p>")
    send = {
        "Table_rotations": {"type": "Table", "runAfter": {},
                            "inputs": {"from": "@body('UrgentRotations')", "format": "HTML"}},
        "Table_requests": {"type": "Table", "runAfter": after("Table_rotations"),
                           "inputs": {"from": "@body('OldRequests')", "format": "HTML", "columns": [
                               {"header": "Request", "value": "@item()?['requestId']"},
                               {"header": "Account", "value": "@item()?['account']"},
                               {"header": "Type", "value": "@item()?['requestType']"},
                               {"header": "For", "value": "@item()?['requestedFor']"},
                               {"header": "Days open", "value": "@item()?['ageDays']"},
                               {"header": "Approver roles", "value": "@join(item()?['approverRoles'], ', ')"}]}},
        "Table_access": {"type": "Table", "runAfter": after("Table_requests"),
                         "inputs": {"from": "@body('ExpiringAccess')", "format": "HTML"}},
        "Send_an_email": send_mail("@{join(outputs('Digest')?['teamEmails'], ';')}",
                                   "Access Approvals - what needs attention today", body, after("Table_access"), sender=None),
    }
    total = ("@add(add(length(body('UrgentRotations')), length(body('OldRequests'))), "
             "length(body('ExpiringAccess')))")
    actions = {
        "Get_digest": conn("shared_sharepointonline", "GetFileContentByPath",
                           {"dataset": "__SITE_URL__", "path": "__FOLDER__/state/digest.json", "inferContentType": False}),
        "Digest": compose(parsed("Get_digest"), after("Get_digest")),
        "Today": compose("@utcNow('yyyy-MM-dd')", after("Digest")),
        "Rotations": {"type": "Select", "runAfter": after("Today"),
                      "inputs": {"from": "@coalesce(outputs('Digest')?['rotations'], json('[]'))",
                                 "select": {"Account": "@item()?['account']", "Platform": "@item()?['platform']",
                                            "Spokesperson": "@item()?['spokesperson']", "Owner": "@item()?['owner']",
                                            "Due": "@item()?['nextDue']", "Days left": days_left}}},
        "UrgentRotations": {"type": "Query", "runAfter": after("Rotations"),
                            "inputs": {"from": "@body('Rotations')", "where": "@lessOrEquals(item()?['Days left'], 7)"}},
        "OldRequests": {"type": "Query", "runAfter": after("UrgentRotations"),
                        "inputs": {"from": "@coalesce(outputs('Digest')?['pendingRequests'], json('[]'))",
                                   "where": "@greaterOrEquals(item()?['ageDays'], 7)"}},
        "ExpiringAccess": {"type": "Query", "runAfter": after("OldRequests"),
                           "inputs": {"from": "@coalesce(outputs('Digest')?['expiringAccess'], json('[]'))",
                                      "where": "@lessOrEquals(item()?['daysLeft'], 14)"}},
        "Anything_to_report": condition({"and": [{"greater": [total, 0]}]}, send, {}, after("ExpiringAccess")),
    }
    trigger = {"Weekdays_at_8": {"type": "Recurrence", "recurrence": {
        "frequency": "Week", "interval": 1, "timeZone": "W. Europe Standard Time",
        "schedule": {"weekDays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
                     "hours": ["8"], "minutes": [0]}}}}
    return flow("Approval Desk - weekday reminder", ["shared_sharepointonline", "shared_office365"], trigger, actions)


# ------------------------------------------------------------------ the "due" branch, shared with the test mail
DAYS_LEFT = ("@if(empty(item()?['nextDue']), 9999, div(sub(ticks(item()?['nextDue']), "
             "ticks(outputs('Today'))), 864000000000))")


def due_branch(R, tail):
    """All -> Due -> Anything_due{Table_due, DueKeys, *tail}. Reads R('accounts') and R('leadDays')
    and needs a Compose 'Today'. tail(run_after) returns the actions after DueKeys (mail, send log)."""
    send_due = {
        "Table_due": {"type": "Table", "runAfter": {}, "inputs": {
            "from": "@body('Due')", "format": "HTML", "columns": [
                {"header": "Safe", "value": "@item()?['Safe']"},
                {"header": "Account", "value": "@item()?['Account']"},
                {"header": "Platform", "value": "@item()?['Platform']"},
                {"header": "Due", "value": "@item()?['Due']"},
                {"header": "Days left (negative = overdue)", "value": "@item()?['Days left']"},
                {"header": "Status", "value": "@item()?['Status']"}]}},
        "DueKeys": {"type": "Select", "runAfter": after("Table_due"),
                    "inputs": {"from": "@body('Due')", "select": "@item()?['Key']"}},
    }
    send_due.update(tail(after("DueKeys")))
    return {
        "All": {"type": "Select", "runAfter": {}, "inputs": {
            "from": "@coalesce(" + R("accounts") + ", json('[]'))",
            "select": {"Key": "@item()?['key']", "Safe": "@coalesce(item()?['safe'], 'No safe')",
                       "Account": "@item()?['account']", "Platform": "@item()?['platform']",
                       "Due": "@item()?['nextDue']", "Days left": DAYS_LEFT,
                       "Status": "@item()?['status']"}}},
        "Due": {"type": "Query", "runAfter": after("All"),
                "inputs": {"from": "@body('All')",
                           "where": "@lessOrEquals(item()?['Days left'], " + R("leadDays") + ")"}},
        "Anything_due": condition({"and": [{"greater": ["@length(body('Due'))", 0]}]}, send_due, {}, after("Due")),
    }


# ------------------------------------------------------------------ weekly rotation reminder (team mode)
def rotation_reminder():
    R = "outputs('R')?['{0}']".format
    recipients = "join(outputs('Recipients'), ';')"
    T = R("team") + "?['{0}']"  # R?['team']?['x'] (team.to etc.: older digests have no team block)
    test_on = "equals(" + R("test") + ", true)"
    kind_of = lambda real: "@if(" + test_on + ", 'test', '" + real + "')"
    test_note = ("@{if(empty(" + T.format("wouldGoTo") + "), '', concat('<p><b>Test.</b> Would go to: ', "
                 + T.format("wouldGoTo") + ", '</p>'))}")
    result_name = ("@{concat(replace(replace(utcNow(), ':', '-'), '.', '-'), '_power-automate_', "
                   "substring(replace(guid(), '-', ''), 0, 8), '.json')}")

    def sent_event(name, kind, to, keys, run_after, extra=None, cc=None):
        """Compose the reminder_sent event and write it into events/ (same naming as approval_completed)."""
        payload = {"kind": kind, "group": None, "to": to, "cc": cc if cc is not None else [], "itemKeys": keys}
        payload.update(extra or {})
        return {
            name + "_result": compose({"id": "@{substring(replace(guid(), '-', ''), 0, 8)}", "type": "reminder_sent",
                                       "at": "@{utcNow()}", "by": "Power Automate", "payload": payload}, run_after),
            "Create_" + name + "_file": conn("shared_sharepointonline", "CreateFile", {
                "dataset": "__SITE_URL__", "folderPath": "__FOLDER__/events", "name": result_name,
                "body": f"@string(outputs('{name}_result'))"}, after(name + "_result")),
        }

    held_body = (test_note + "<p>No rotation reminders were sent this week: the newest export of at least one source feeding them "
                 "is older than @{" + R("maxImportAgeDays") + "} days. Please import fresh exports in the tool; "
                 "the reminders resume on the next Monday after that.</p>@{body('Table_sources')}"
                 "<p style=\"color:#7A7870\">Data as of @{outputs('Digest')?['generatedAt']}.</p>")
    held = {
        "Table_sources": {"type": "Table", "runAfter": {}, "inputs": {
            "from": "@coalesce(" + R("feedingSources") + ", json('[]'))", "format": "HTML", "columns": [
                {"header": "Source", "value": "@item()?['name']"},
                {"header": "Kind", "value": "@item()?['kind']"},
                {"header": "Last import", "value": "@item()?['lastImport']"},
                {"header": "Fresh until", "value": "@item()?['freshUntil']"}]}},
        "Send_held_mail": send_mail("@{" + recipients + "}",
                                    "@{" + T.format("subjectPrefix") + "}Rotation reminders held: exports older than @{" + R("maxImportAgeDays") + "} days",
                                    held_body, after("Table_sources")),
    }
    held.update(sent_event("Held", kind_of("held"), "@outputs('Recipients')", [], after("Send_held_mail"),
                           {"reason": "stale-import"}))

    team_body = (test_note + "<p>These social-media passwords are due within @{" + R("leadDays") + "} days or overdue. "
                 "Please make sure they are changed in the vault. This reminder repeats every Monday "
                 "until each password is rotated.</p>@{body('Table_due')}"
                 "<p style=\"color:#7A7870\">Data as of @{outputs('Digest')?['generatedAt']}.</p>")
    def team_tail(run_after):
        tail = {"Send_team_mail": send_mail("@{" + recipients + "}",
            "@{" + T.format("subjectPrefix") + "}Password rotations due: @{length(body('Due'))} account(s)",
            team_body, run_after)}
        tail.update(sent_event("Team", kind_of("team"), "@outputs('Recipients')", "@body('DueKeys')", after("Send_team_mail")))
        return tail

    team = due_branch(R, team_tail)
    G = "items('Groups')?['{0}']".format
    group_columns = [
        {"header": "Safe", "value": "@item()?['Safe']"},
        {"header": "Account", "value": "@item()?['Account']"},
        {"header": "Platform", "value": "@item()?['Platform']"},
        {"header": "Due", "value": "@item()?['Due']"},
        {"header": "Days left (negative = overdue)", "value": "@item()?['Days left']"},
        {"header": "Status", "value": "@item()?['Status']"},
        {"header": "Also reminded", "value": "@item()?['Also reminded']"}]
    group_body = ("@{if(" + G("noRecipient") + ", '', concat('<p>Hello ', " + G("toName") + ", ',</p>'))}"
                  "@{if(empty(" + G("wouldGoTo") + "), '', concat('<p><b>Test.</b> Would go to: ', " + G("wouldGoTo") + ", '</p>'))}"
                  "<p>These passwords of social-media accounts you look after are due within @{" + R("leadDays") + "} days "
                  "or overdue. Please change them in the vault. This reminder repeats every Monday until each password "
                  "is rotated.</p>@{body('Group_table')}"
                  "<p style=\"color:#7A7870\">Data as of @{outputs('Digest')?['generatedAt']}.</p>")
    send_group = {
        "Group_table": {"type": "Table", "runAfter": {}, "inputs": {
            "from": "@body('Group_due')", "format": "HTML", "columns": group_columns}},
        "Group_keys": {"type": "Select", "runAfter": after("Group_table"),
                       "inputs": {"from": "@body('Group_due')", "select": "@item()?['Key']"}},
        "Send_group_mail": send_mail(
            "@{join(" + G("to") + ", ';')}",
            "@{" + G("subjectPrefix") + "}@{if(" + G("noRecipient")
            + ", 'Password rotations due, no person found: ', 'Password rotation due: ')}"
            "@{length(body('Group_due'))} account(s)",
            group_body, after("Group_keys"),
            # an empty CC list gives null, not '' (a non-interpolated expression keeps null; "@{...}" would make it '')
            cc="@if(empty(" + G("cc") + "), null, join(" + G("cc") + ", ';'))"),
    }
    send_group.update(sent_event("Group", "@" + G("kind"), "@" + G("to"), "@body('Group_keys')",
                                 after("Send_group_mail"), {"group": "@" + G("key")}, cc="@" + G("cc")))
    group_actions = {
        "Group_all": {"type": "Select", "runAfter": {}, "inputs": {
            "from": "@" + G("accounts"),
            "select": {"Key": "@item()?['key']", "Safe": "@coalesce(item()?['safe'], 'No safe')",
                       "Account": "@item()?['account']", "Platform": "@item()?['platform']",
                       "Due": "@item()?['nextDue']", "Days left": DAYS_LEFT,
                       "Status": "@item()?['status']",
                       "Also reminded": "@join(coalesce(item()?['alsoTo'], json('[]')), ', ')"}}},
        "Group_due": {"type": "Query", "runAfter": after("Group_all"),
                      "inputs": {"from": "@body('Group_all')",
                                 "where": "@lessOrEquals(item()?['Days left'], " + R("leadDays") + ")"}},
        "Group_anything_due": condition({"and": [{"greater": ["@length(body('Group_due'))", 0]}]}, send_group, {},
                                        after("Group_due")),
    }
    person = {
        "Groups": {"type": "Foreach", "foreach": "@coalesce(" + R("groups") + ", json('[]'))",
                   "actions": group_actions, "runAfter": {},
                   "runtimeConfiguration": {"concurrency": {"repetitions": 1}}},
    }
    fresh = {
        "Team_mode": condition({"and": [{"equals": ["@" + R("mode"), "team"]}]}, team, person, {}),
    }
    actions = {
        "Get_digest": conn("shared_sharepointonline", "GetFileContentByPath",
                           {"dataset": "__SITE_URL__", "path": "__FOLDER__/state/digest.json", "inferContentType": False}),
        "Digest": compose(parsed("Get_digest"), after("Get_digest")),
        "Today": compose("@utcNow('yyyy-MM-dd')", after("Digest")),
        "R": compose("@outputs('Digest')?['rotationReminders']", after("Today")),
        # the shared mailbox is a setting; when it is empty the team's own addresses receive the mail
        # team.to comes from the digest (test redirect applied); in test mode it is used even when empty, so a
        # bad test address fails the mail action instead of falling back to real people
        "Recipients": compose("@if(" + test_on + ", " + T.format("to") + ", if(empty(" + T.format("to") + "), "
                              "if(empty(" + R("teamMailbox") + "), outputs('Digest')?['teamEmails'], " + R("teamMailbox") + "), "
                              + T.format("to") + "))", after("R")),
        "Fresh": {"type": "If",
                  "expression": "@and(not(empty(" + R("freshUntil") + ")), lessOrEquals(outputs('Today'), "
                                + R("freshUntil") + "))",
                  "actions": fresh, "else": {"actions": held}, "runAfter": after("Recipients")},
    }
    trigger = {"Mondays_at_8": {"type": "Recurrence", "recurrence": {
        "frequency": "Week", "interval": 1, "timeZone": "W. Europe Standard Time",
        "schedule": {"weekDays": ["Monday"], "hours": ["8"], "minutes": [0]}}}}
    return flow("Approval Desk - weekly rotation reminder", ["shared_sharepointonline", "shared_office365"], trigger, actions)


# ------------------------------------------------------------------ escalation of overdue rotations
def rotation_escalation():
    """Weekly, half an hour after the reminder: for every group of digest.rotationEscalation one mail about the
    accounts that are overdue enough for its level (the days are recomputed here, as in the reminder), then a
    reminder_sent event of kind 'escalation' with the level. Does nothing unless the team switched escalation on
    and the exports are fresh (the reminder flow already reports a held week)."""
    E = "outputs('E')?['{0}']".format
    R = "outputs('Digest')?['rotationReminders']?['{0}']".format
    G = "items('Escalations')?['{0}']".format
    result_name = ("@{concat(replace(replace(utcNow(), ':', '-'), '.', '-'), '_power-automate_', "
                   "substring(replace(guid(), '-', ''), 0, 8), '.json')}")
    body = ("@{if(empty(" + G("toName") + "), '', concat('<p>Hello ', " + G("toName") + ", ',</p>'))}"
            "@{if(empty(" + G("wouldGoTo") + "), '', concat('<p><b>Test.</b> Would go to: ', " + G("wouldGoTo") + ", '</p>'))}"
            "<p>@{" + G("intro") + "}</p>@{body('Table_esc')}"
            "<p style=\"color:#7A7870\">Data as of @{outputs('Digest')?['generatedAt']}.</p>")
    send = {
        "Table_esc": {"type": "Table", "runAfter": {}, "inputs": {
            "from": "@body('Esc_due')", "format": "HTML", "columns": [
                {"header": "Safe", "value": "@item()?['Safe']"},
                {"header": "Account", "value": "@item()?['Account']"},
                {"header": "Platform", "value": "@item()?['Platform']"},
                {"header": "Due", "value": "@item()?['Due']"},
                {"header": "Days left (negative = overdue)", "value": "@item()?['Days left']"},
                {"header": "Responsible", "value": "@item()?['Responsible']"},
                {"header": "Status", "value": "@item()?['Status']"}]}},
        "Esc_keys": {"type": "Select", "runAfter": after("Table_esc"),
                     "inputs": {"from": "@body('Esc_due')", "select": "@item()?['Key']"}},
        "Send_escalation_mail": send_mail(
            "@{join(" + G("to") + ", ';')}",
            "@{" + G("subjectPrefix") + "}Overdue password rotations: @{length(body('Esc_due'))} account(s)"
            "@{if(empty(" + G("about") + "), '', concat(', looked after by ', " + G("about") + "))}",
            body, after("Esc_keys"),
            cc="@if(empty(" + G("cc") + "), null, join(" + G("cc") + ", ';'))"),
        "Escalation_result": compose({"id": "@{substring(replace(guid(), '-', ''), 0, 8)}", "type": "reminder_sent",
                                      "at": "@{utcNow()}", "by": "Power Automate",
                                      "payload": {"kind": "@" + G("kind"), "level": "@" + G("level"), "group": "@" + G("key"),
                                                  "to": "@" + G("to"), "cc": "@" + G("cc"), "itemKeys": "@body('Esc_keys')"}},
                                     after("Send_escalation_mail")),
        "Create_escalation_file": conn("shared_sharepointonline", "CreateFile", {
            "dataset": "__SITE_URL__", "folderPath": "__FOLDER__/events", "name": result_name,
            "body": "@string(outputs('Escalation_result'))"}, after("Escalation_result")),
    }
    group_actions = {
        "Esc_all": {"type": "Select", "runAfter": {}, "inputs": {
            "from": "@" + G("accounts"),
            "select": {"Key": "@item()?['key']", "Safe": "@coalesce(item()?['safe'], 'No safe')",
                       "Account": "@item()?['account']", "Platform": "@item()?['platform']",
                       "Due": "@item()?['nextDue']", "Days left": DAYS_LEFT,
                       "Responsible": "@coalesce(item()?['responsible'], '')",
                       "Status": "@item()?['status']"}}},
        "Esc_due": {"type": "Query", "runAfter": after("Esc_all"),
                    "inputs": {"from": "@body('Esc_all')",
                               "where": "@lessOrEquals(item()?['Days left'], " + G("maxDaysLeft") + ")"}},
        "Esc_anything_due": condition({"and": [{"greater": ["@length(body('Esc_due'))", 0]}]}, send, {}, after("Esc_due")),
    }
    go = {
        "Escalations": {"type": "Foreach", "foreach": "@coalesce(" + E("groups") + ", json('[]'))",
                        "actions": group_actions, "runAfter": {},
                        "runtimeConfiguration": {"concurrency": {"repetitions": 1}}},
    }
    actions = {
        "Get_digest": conn("shared_sharepointonline", "GetFileContentByPath",
                           {"dataset": "__SITE_URL__", "path": "__FOLDER__/state/digest.json", "inferContentType": False}),
        "Digest": compose(parsed("Get_digest"), after("Get_digest")),
        "Today": compose("@utcNow('yyyy-MM-dd')", after("Digest")),
        # older digests have no rotationEscalation: null, so nothing is sent
        "E": compose("@outputs('Digest')?['rotationEscalation']", after("Today")),
        "On_and_fresh": {"type": "If",
                         "expression": "@and(equals(" + E("on") + ", true), not(empty(" + R("freshUntil") + ")), "
                                       "lessOrEquals(outputs('Today'), " + R("freshUntil") + "))",
                         "actions": go, "else": {"actions": {}}, "runAfter": after("E")},
    }
    trigger = {"Mondays_at_8_30": {"type": "Recurrence", "recurrence": {
        "frequency": "Week", "interval": 1, "timeZone": "W. Europe Standard Time",
        "schedule": {"weekDays": ["Monday"], "hours": ["8"], "minutes": [30]}}}}
    return flow("Approval Desk - rotation escalation", ["shared_sharepointonline", "shared_office365"], trigger, actions)


# ------------------------------------------------------------------ rotation reminder by hand (asked for in the tool)
def html_text(expr):
    """Text typed by a person, safe inside an HTML mail body."""
    return "replace(replace(replace(coalesce(" + expr + ", ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;')"


def rotation_reminder_now():
    """For a reminder_requested event in events/: one mail to the people the event names, with the account(s) and
    days left as of today, then a reminder_sent event of kind 'manual' that names the request. The event carries
    everything; no other file is read. Any other new file in events/ ends the run at the condition."""
    P = "outputs('Event')?['payload']?['{0}']".format
    test_on = "equals(" + P("test") + ", true)"
    body = ("@{if(empty(" + P("wouldGoTo") + "), '', concat('<p><b>Test.</b> Would go to: ', " + html_text(P("wouldGoTo")) + ", '</p>'))}"
            "<p>@{" + html_text(P("requestedBy")) + "} asks you to change "
            "@{if(equals(length(body('Now_all')), 1), 'this password', 'these passwords')} of the social-media "
            "accounts you look after in the vault.</p>"
            "@{if(empty(" + P("note") + "), '', concat('<p>', " + html_text(P("note")) + ", '</p>'))}"
            "@{body('Table_now')}")
    send = {
        "Today": compose("@utcNow('yyyy-MM-dd')", {}),
        "Now_all": {"type": "Select", "runAfter": after("Today"), "inputs": {
            "from": "@coalesce(" + P("accounts") + ", json('[]'))",
            "select": {"Key": "@item()?['key']", "Safe": "@coalesce(item()?['safe'], 'No safe')",
                       "Account": "@item()?['account']", "Platform": "@item()?['platform']",
                       "Due": "@item()?['nextDue']", "Days left": DAYS_LEFT,
                       "Status": "@item()?['status']"}}},
        "Table_now": {"type": "Table", "runAfter": after("Now_all"), "inputs": {
            "from": "@body('Now_all')", "format": "HTML", "columns": [
                {"header": "Safe", "value": "@item()?['Safe']"},
                {"header": "Account", "value": "@item()?['Account']"},
                {"header": "Platform", "value": "@item()?['Platform']"},
                {"header": "Due", "value": "@item()?['Due']"},
                {"header": "Days left (negative = overdue)", "value": "@item()?['Days left']"},
                {"header": "Status", "value": "@item()?['Status']"}]}},
        "Now_keys": {"type": "Select", "runAfter": after("Table_now"),
                     "inputs": {"from": "@body('Now_all')", "select": "@item()?['Key']"}},
        "Send_now_mail": send_mail(
            "@{join(" + P("to") + ", ';')}",
            "@{if(" + test_on + ", '[TEST] ', '')}Password rotation due: @{length(body('Now_all'))} account(s)",
            body, after("Now_keys"),
            cc="@if(empty(" + P("cc") + "), null, join(" + P("cc") + ", ';'))"),
        "Now_result": compose({"id": "@{substring(replace(guid(), '-', ''), 0, 8)}", "type": "reminder_sent",
                               "at": "@{utcNow()}", "by": "Power Automate",
                               "payload": {"kind": "@if(" + test_on + ", 'test', 'manual')", "group": None,
                                           "to": "@" + P("to"), "cc": "@coalesce(" + P("cc") + ", json('[]'))",
                                           "itemKeys": "@body('Now_keys')",
                                           "requestEventId": "@{outputs('Event')?['id']}",
                                           "requestedBy": "@{" + P("requestedBy") + "}"}},
                              after("Send_now_mail")),
        "Create_now_file": conn("shared_sharepointonline", "CreateFile", {
            "dataset": "__SITE_URL__", "folderPath": "__FOLDER__/events",
            "name": "@{concat(replace(replace(utcNow(), ':', '-'), '.', '-'), '_power-automate_', substring(replace(guid(), '-', ''), 0, 8), '.json')}",
            "body": "@string(outputs('Now_result'))"}, after("Now_result")),
    }
    actions = {}
    actions.update(read_json_file("Get_file_content", "@triggerOutputs()?['body/{Identifier}']", {}))
    actions["Event"] = compose(parsed("Get_file_content"), after("Get_file_content"))
    actions["Is_reminder_request"] = condition(
        {"and": [{"equals": ["@outputs('Event')?['type']", "reminder_requested"]}]}, send, {}, after("Event"))
    return flow("Approval Desk - rotation reminder by hand", ["shared_sharepointonline", "shared_office365"],
                {"When_a_file_is_created": sp_file_trigger("GetOnNewFileItems", "events")}, actions)


# ------------------------------------------------------------------ test mail (smoke test, no SharePoint)
def test_mail():
    """Throwaway flow that proves scheduled reminder mails work: a 5-minute schedule, the Outlook
    connection from the factory and the due branch of the rotation reminder, fed with demo
    accounts dated relative to today. Placeholders __TEST_TO__ (the tester's address) and
    __STOP_AT__ (UTC time after which it sends nothing) are filled by prepare_flows.py."""
    R = "outputs('R')?['{0}']".format

    def demo(key, safe, account, platform, days, status):
        due = None if days is None else "@{addDays(utcNow(), " + str(days) + ", 'yyyy-MM-dd')}"
        return {"key": key, "safe": safe, "account": account, "platform": platform, "nextDue": due, "status": status}

    sample = {"leadDays": 30, "accounts": [
        demo("demo-1", "SM-DEMO-01", "demo_overdue", "LinkedIn", -3, "Expired"),
        demo("demo-2", "SM-DEMO-02", "demo_in_10_days", "Instagram", 10, "Not Expiring Yet"),
        demo("demo-3", None, "demo_in_30_days_no_safe", "X", 30, "Not Expiring Yet"),
        demo("demo-4", "SM-DEMO-04", "demo_in_31_days", "TikTok", 31, "Not Expiring Yet"),
        demo("demo-5", "SM-DEMO-05", "demo_without_date", "WeChat", None, "Unknown")]}
    body = ("<p><b>Test of the automatic reminder mail.</b> Power Automate sent this on its own, run "
            "@{workflow()?['run']?['name']} at @{utcNow()} (UTC). It repeats every 5 minutes until "
            "__STOP_AT__ (UTC) and then stops by itself; turn it off sooner under My flows.</p>"
            "<p>Demo data, no real accounts. Expected: 3 rows (days left -3, 10 and 30; "
            "the one without a safe shows 'No safe'), not the 31-day one and not the one without a date.</p>"
            "@{body('Table_due')}")

    def tail(run_after):
        return {"Send_test_mail": send_mail("__TEST_TO__", "[TEST] Password rotations due: @{length(body('Due'))} account(s)",
            body, run_after)}

    on = {"Today": compose("@utcNow('yyyy-MM-dd')", {})}
    on["R"] = compose(sample, after("Today"))
    branch = due_branch(R, tail)
    branch["All"]["runAfter"] = after("R")
    on.update(branch)
    actions = {"Before_stop_time": condition("@less(ticks(utcNow()), ticks('__STOP_AT__'))", on, {}, {})}
    trigger = {"Every_5_minutes": {"type": "Recurrence", "recurrence": {"frequency": "Minute", "interval": 5}}}
    return flow("ZZ Test - reminder mail every 5 minutes", ["shared_office365"], trigger, actions)


# ------------------------------------------------------------------ Office Script read-export.ts
def run_script(file_expr, values, run_after):
    """Excel action "Run script". All parameters are always passed; "-" means unused."""
    params = {"mode": "-", "today": "-", "reports": "-", "log": "-", "settings": "-"}
    params.update(values)
    return conn("shared_excelonlinebusiness", "__RUN_SCRIPT__",
                dict({"file": file_expr}, **{"ScriptParameters/" + k: v for k, v in params.items()}), run_after)


# ------------------------------------------------------------------ reminders straight from the exports folder
def rotation_exports():
    """Password reminders from the two exports in the exports folder, without the tool being opened.
    Runs every weekday at 08:00 (not on Saturday or Sunday) and always reads the newest export of each kind.
    The Office Script decides who is reminded (office-scripts/read-export.ts, mode plan): 4, 2 and 1 week
    before the due date (the stages in Settings; on a weekend the Friday before), then weekly while
    overdue. This flow reads, sends and keeps the send log in state/. The log is read again right before
    writing, so that a run in between does not lose entries."""
    it = "items('Each_file')?['{0}']".format
    log_path = "__FOLDER__/state/__LOG_FILE__"
    admins_path = "__FOLDER__/state/access-admins.json"
    log_text = "@base64ToString(body('{0}')?['$content'])".format

    def variable(name, kind, value, run_after):
        return {"type": "InitializeVariable", "runAfter": run_after,
                "inputs": {"variables": [{"name": name, "type": kind, "value": value}]}}

    def append(name, value, run_after):
        return {"type": "AppendToArrayVariable", "inputs": {"name": name, "value": value}, "runAfter": run_after}

    def stop(message):
        return {"Stop_" + message[0]: {"type": "Terminate", "runAfter": {},
                                       "inputs": {"runStatus": "Failed", "runError": {"code": message[0], "message": message[1]}}}}

    def status(action, code):
        return {"equals": ["@outputs('" + action + "')?['statusCode']", code]}

    either = ["Succeeded", "Failed"]
    always = ["Succeeded", "Failed", "TimedOut", "Skipped"]
    steps = {
        "List_files": conn("shared_sharepointonline", "GetFileItems",
                           {"dataset": "__EXPORT_SITE__", "table": "__EXPORT_LIBRARY__", "folderPath": "__EXPORT_FOLDER__",
                            "$orderby": "Created desc", "$top": 20}, {}),
        "Xlsx": {"type": "Query", "runAfter": after("List_files"),
                 "inputs": {"from": "@body('List_files')?['value']",
                            "where": "@endsWith(toLower(item()?['{FilenameWithExtension}']), '.xlsx')"}},
        # the newest six hold both kinds even when somebody uploads a file twice
        "Each_file": {"type": "Foreach", "foreach": "@take(body('Xlsx'), 6)", "runAfter": after("Xlsx"),
                      "runtimeConfiguration": {"concurrency": {"repetitions": 1}},
                      "actions": {
                          "Read_file": run_script("@" + it("{Identifier}"), {"mode": "extract", "today": "@outputs('Today')"}, {}),
                          "Keep_report": append("Reports", {
                              "file": "@" + it("{FilenameWithExtension}"), "created": "@" + it("Created"),
                              "id": "@" + it("{Identifier}"), "report": "@body('Read_file')?['result']"}, after("Read_file")),
                          "Keep_unreadable": append("Reports", {
                              "file": "@" + it("{FilenameWithExtension}"), "created": "@" + it("Created")},
                              {"Read_file": ["Failed", "TimedOut"]})}},
        # Power Automate marks the loop failed when one file could not be read, even though Keep_unreadable noted it:
        # go on, the plan holds the reminders when an unreadable file is newer than the exports (seen 2026-12-18)
        "Readable": {"type": "Query", "runAfter": {"Each_file": ["Succeeded", "Failed"]},
                     "inputs": {"from": "@variables('Reports')", "where": "@not(empty(item()?['id']))"}},
        "Something_readable": condition({"and": [{"greater": ["@length(body('Readable'))", 0]}]}, {},
                                        stop(("NoExport", "No readable Excel file in the exports folder.")), after("Readable")),
        "Find_log": conn("shared_sharepointonline", "GetFileMetadataByPath",
                         {"dataset": "__SITE_URL__", "path": log_path}, after("Something_readable")),
        # only "not found" means a first run; any other error must not look like an empty log
        "Log_known": condition({"or": [status("Find_log", 200), status("Find_log", 404)]}, {},
                               stop(("LogUnreadable", "The send log could not be read. Nothing was sent.")), {"Find_log": either}),
        "Log_exists": condition({"and": [status("Find_log", 200)]}, {
            "Get_log": conn("shared_sharepointonline", "GetFileContent",
                            {"dataset": "__SITE_URL__", "id": "@body('Find_log')?['Id']", "inferContentType": False}),
            "Use_log": {"type": "SetVariable", "inputs": {"name": "Log", "value": log_text("Get_log")}, "runAfter": after("Get_log")},
        }, {}, after("Log_known")),
        "Plan": run_script("@first(body('Readable'))?['id']", {
            "mode": "plan", "today": "@outputs('Today')", "reports": "@string(variables('Reports'))",
            "log": "@variables('Log')", "settings": "@string(outputs('Settings'))"}, after("Log_exists")),
        "Mails": {"type": "Foreach", "foreach": "@body('Plan')?['result']?['mails']", "runAfter": after("Plan"),
                  "runtimeConfiguration": {"concurrency": {"repetitions": 1}},
                  "actions": {
                      "Send_reminder": send_mail("@items('Mails')?['to']", "@items('Mails')?['subject']", "@items('Mails')?['html']", {},
                                                 cc="@if(empty(items('Mails')?['cc']), null, items('Mails')?['cc'])"),
                      "Keep_sent": append("Sent", "@setProperty(items('Mails')?['log'], 'at', utcNow())", after("Send_reminder"))}},
        # who each account's reminders go to, for the tool: overwritten on every run that was not held
        "Roster": condition("@not(empty(body('Plan')?['result']?['data']))", {
            "Find_admins": conn("shared_sharepointonline", "GetFileMetadataByPath", {"dataset": "__SITE_URL__", "path": admins_path}),
            "Admins_there": condition({"and": [status("Find_admins", 200)]}, {
                "Update_admins": conn("shared_sharepointonline", "UpdateFile",
                                      {"dataset": "__SITE_URL__", "id": "@body('Find_admins')?['Id']", "body": "@body('Plan')?['result']?['data']"}),
            }, {
                "Admins_missing": condition({"and": [status("Find_admins", 404)]}, {
                    "Create_admins": conn("shared_sharepointonline", "CreateFile",
                                          {"dataset": "__SITE_URL__", "folderPath": "__FOLDER__/state", "name": "access-admins.json",
                                           "body": "@body('Plan')?['result']?['data']"}),
                }, {}, {}),
            }, {"Find_admins": either}),
        }, {}, after("Plan")),
        "Something_sent": condition({"and": [{"greater": ["@length(variables('Sent'))", 0]}]}, {
            "Find_log_again": conn("shared_sharepointonline", "GetFileMetadataByPath", {"dataset": "__SITE_URL__", "path": log_path}),
            "Log_there": condition({"and": [status("Find_log_again", 200)]}, {
                "Get_log_again": conn("shared_sharepointonline", "GetFileContent",
                                      {"dataset": "__SITE_URL__", "id": "@body('Find_log_again')?['Id']", "inferContentType": False}),
                "Update_log": conn("shared_sharepointonline", "UpdateFile",
                                   {"dataset": "__SITE_URL__", "id": "@body('Find_log_again')?['Id']",
                                    "body": "@string(union(json(" + log_text("Get_log_again")[1:] + "), variables('Sent')))"}, after("Get_log_again")),
            }, {
                "Log_missing": condition({"and": [status("Find_log_again", 404)]}, {
                    "Create_log": conn("shared_sharepointonline", "CreateFile",
                                       {"dataset": "__SITE_URL__", "folderPath": "__FOLDER__/state", "name": "__LOG_FILE__",
                                        "body": "@string(variables('Sent'))"}),
                }, stop(("LogNotWritten", "Mails were sent, but the send log could not be written.")), {}),
            }, {"Find_log_again": either}),
        }, {}, {"Mails": always}),
        # a failed mail must turn the run red, although the steps after it went on
        "All_sent": condition({"and": [{"equals": ["@length(variables('Sent'))", "@length(coalesce(body('Plan')?['result']?['mails'], json('[]')))"]},
                                       {"equals": ["@empty(body('Plan')?['result'])", False]}]}, {},
                              stop(("NotAllSent", "Not every reminder could be sent. The next run tries the missing ones again.")), after("Something_sent")),
    }
    actions = {
        # stages: days before the due date; a change of the rule is made here, in the flow, without new code
        "Settings": compose({"mode": "__MODE__", "stages": [28, 14, 7], "leadDays": "@int('__LEAD_DAYS__')", "repeatDays": 7, "maxAgeDays": 14,
                             "team": "__TEAM_MAILBOX__", "testTo": "__TEST_TO__",
                             "gapsTo": "__GAPS_TO__"}, {}),
        "Today": compose("@convertTimeZone(utcNow(), 'UTC', 'W. Europe Standard Time', 'yyyy-MM-dd')", after("Settings")),
        "Reports": variable("Reports", "array", [], after("Today")),
        "Sent": variable("Sent", "array", [], after("Reports")),
        "Log": variable("Log", "string", "[]", after("Sent")),
    }
    # a workbook Excel cannot open made the default retries take 23 minutes (502, 2026-12-18): one retry, 10 minutes each
    for action in (steps["Each_file"]["actions"]["Read_file"], steps["Plan"]):
        action["inputs"]["retryPolicy"] = {"type": "fixed", "count": 1, "interval": "PT1M"}
        action["limit"] = {"timeout": "PT10M"}
    steps["List_files"]["runAfter"] = after("Log")
    actions.update(steps)
    trigger = {"Weekdays_at_8": {"type": "Recurrence", "recurrence": {
        "frequency": "Week", "interval": 1, "timeZone": "W. Europe Standard Time",
        "schedule": {"weekDays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], "hours": ["8"], "minutes": [0]}}}}
    name = "Approval Desk - password reminders on weekdays"
    return flow(name + "__SUFFIX__", ["shared_sharepointonline", "shared_excelonlinebusiness", "shared_office365"], trigger, actions)


# ------------------------------------------------------------------ test: read a new export
def test_export():
    """Throwaway flow: a new .xlsx in the exports folder is read by the Office Script
    office-scripts/read-export.ts, and the counts go to the tester. It shows whether a team can
    drop exports into a folder instead of importing them in the tool. prepare_flows.py takes the
    ids of the script and the library from the code view of an action picked by hand: they are
    Power Automate's own (same way as in another project, where it ran in the real environment)."""
    name = "triggerOutputs()?['body/{FilenameWithExtension}']"
    trigger = sp_file_trigger("GetOnNewFileItems", "")
    trigger["inputs"]["parameters"] = {"dataset": "__EXPORT_SITE__", "table": "__EXPORT_LIBRARY__",
                                       "folderPath": "__EXPORT_FOLDER__"}
    R = "body('Read_export')?['result']?['{0}']".format
    read = {
        "Read_export": run_script("@triggerOutputs()?['body/{Identifier}']", {"mode": "check"}, {}),
        "Send_result_mail": send_mail("__TEST_TO__",
            "[TEST] Export read: @{" + R("kind") + "}, @{" + R("kept") + "} usable rows@{if(equals(" + R("ok") + ", true), '', ' - PLEASE CHECK')}",
            "<p><b>Test: a new file in the exports folder was read.</b></p><p>File: @{" + name + "}</p>"
            "<p>@{join(" + R("lines") + ", '<br>')}</p><p>Counts only. Nothing was imported and no reminder was sent.</p>",
            after("Read_export"), sender=None),
        "Send_error_mail": send_mail("__TEST_TO__", "[TEST] Export could not be read",
            "<p><b>Test: a new file arrived, but the script could not read it.</b></p><p>File: @{" + name + "}</p>"
            "<p>Open the run in Power Automate: the red step Read_export holds the message.</p>",
            {"Read_export": ["Failed", "TimedOut"]}, sender=None),
    }
    actions = {"Is_xlsx": condition("@endsWith(toLower(" + name + "), '.xlsx')", read, {}, {})}
    return flow("ZZ Test - read a new export", ["shared_sharepointonline", "shared_excelonlinebusiness", "shared_office365"],
                {"When_an_export_arrives": trigger}, actions)


def render():
    return {
        "identity-stamp-events": identity_stamp("events"),
        "identity-stamp-imports": identity_stamp("imports"),
        "approval": approval(),
        "reminder": reminder(),
        "rotation-reminder": rotation_reminder(),
        "rotation-escalation": rotation_escalation(),
        "rotation-reminder-now": rotation_reminder_now(),
        "test-mail": test_mail(),
        "test-export": test_export(),
        "rotation-exports": rotation_exports(),
    }


def main(argv):
    files = {name: json.dumps(d, indent=2, ensure_ascii=True) + "\n" for name, d in render().items()}
    if argv[:1] == ["--check"]:
        stale = [n for n, t in files.items() if not (OUT / f"{n}.json").exists() or (OUT / f"{n}.json").read_text() != t]
        print("flow definitions up to date" if not stale else "outdated: " + ", ".join(stale) + " - run python3 scripts/build_flow_definitions.py")
        return 1 if stale else 0
    OUT.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (OUT / f"{name}.json").write_text(text)
    print("wrote " + ", ".join(files))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
