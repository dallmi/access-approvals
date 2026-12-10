You are helping me prepare an automated password-rotation reminder for our corporate social-media accounts. I have two Excel downloads. Please analyse them and answer the questions below. Do not change the files.

## Background

- Our social-media accounts are stored in the privileged-access vault CyberArk. Every password has to be changed every 180 days.
- The plan: a weekly reminder mail for every account that expires within 30 days or is overdue. It goes to the community's Access Admins, with the team's shared mailbox in CC. It stops once the password has been changed.
- The Access Admins are the members of the community's `PWADM` entitlement in the entitlement system AGNES.

## The two files (both: sheet `Export`)

1. **CyberArk Power BI download** (`data (1).xlsx`, 26 columns, all teams, not only social media). Important columns: `VAULTID`, `SAFE`, `NAME (Click to open in CyberArk)`, `ADDRESS`, `USERNAME`, `USER`, `APPROVER`, `Team`, `Subteam`, `RotationComplianceStatus`, `Deleted`, `LASTMODIFIEDBY`, `LASTMODIFIEDDATE`, `RotationTargetDays`, `RotationTargetDate`, `DaysUntilRotationDue`.
2. **AGNES entitlements download** (`Entitlements.xlsx`, 36 columns, all assets). Important columns: `IdentityID`, `Email Address`, `PersonaType`, `PersonaSubType`, `AssetName`, `AssetID`, `ResourceID`, `AccessReferenceKey`, `AccessRightName`, `VALIDFROM`, `VALIDTO`, `Status`, `UpdateDate`, `DESCRIPTION`.

If you can run Python (pandas), use it and read every ID column as text. Otherwise use Excel filters. Either way, say for each answer how you got it.

## Rules for your answer

- **No personal data**: no names, e-mail addresses, GPNs or identity IDs.
- **Mask IDs**: write `SM-<id>` instead of `SM-00012345`, and `CYBERARK_SM-<id>_USERS` instead of the real group.
- Give counts, value lists of categories, and naming patterns with IDs masked.
- Mark every statement as **[counted]** (checked in the data) or **[assumption]**.
- If a column is missing or named differently, say so and carry on.

## Questions

**Q1. Import basics**
- Number of rows per file.
- Do the column names match the lists above exactly? List any differences.
- How do dates look? Real Excel dates or text, and in which format?
- How do booleans look? `TRUE`/`FALSE`, `WAHR`/`FALSCH`, or text?
- Do ID columns have leading zeros? Are there empty cells in the important columns?

**Q2. Social-media scope in the CyberArk file**
- All distinct values of `Team` and `Subteam`, with row counts.
- How many rows have a `SAFE` starting with `SM-`?
- Does `Team` = social media give exactly the same rows as `SAFE` like `SM-%`? If not, describe the difference.
- In scope: how many rows have `Deleted` = true?
- Hosts in `ADDRESS` (linkedin.com, instagram.com …), with counts.

**Q3. Due dates in scope** (not deleted)
- Distribution of `RotationTargetDays`: is it always 180, or is 90 also present?
- Distribution of `RotationComplianceStatus`, with counts.
- Earliest and latest `RotationTargetDate`.
- How many accounts are overdue today, how many are due within 30 days, and how many in the next 60 days?
- Is `DaysUntilRotationDue` = `RotationTargetDate` − download date, or computed differently?

**Q4. Real password change or onboarding?** (in scope)
- Group the values of `LASTMODIFIEDBY` by pattern, with counts. Patterns: starts with `CPM-`, starts with `PACLI`, looks like a personal ID, other.
- Is `LASTMODIFIEDDATE` clustered on a few days (onboarding batch)? Give the top 5 dates with counts.
- Cross-table of the `LASTMODIFIEDBY` pattern × `RotationComplianceStatus`.
- Proposed rule for "the password was really changed", based on what you see.

**Q5. The link between the two files (most important question)**

Take the social-media safes from Q2. In the AGNES file, search the columns `AccessRightName`, `AssetName`, `ResourceID`, `AccessReferenceKey` and `DESCRIPTION` for:
- (a) the full `SAFE` value,
- (b) only the number from `SM-<id>`,
- (c) the group names from `USER` and `APPROVER`,
- (d) the text `PWADM`,
- (e) the text `Social`.

For each search: number of AGNES rows found, in which column, and the naming pattern with IDs masked.

Then answer:
- Is there exactly one `PWADM` entitlement per social-media safe? How many safes have none, exactly one, or several?
- If there is no link via the safe number: is there a community name in `AccessRightName` that can be matched to the safe or the account in a different way?

**Q6. Recipient quality**, only for the PWADM entitlements from Q5
- Values of `Status`, with counts.
- How many rows have `VALIDTO` = `9999-12-31` (or similar), and how many have an end date in the past?
- Values of `PersonaType`: are there technical identities among them?
- How many members have no e-mail address?
- Distribution of active admins with an e-mail per safe (0 / 1 / 2–3 / more).

**Q7. Freshness**
- Latest `UpdateDate` in the AGNES file.
- Is a download or as-of date visible in the CyberArk file?

**Q8. Summary**

Five sentences at most:
- Is a deterministic link CyberArk safe → Access Admin e-mail possible with only these two files?
- If not, what is missing?
- Which open questions only CyberArk's team or AGNES can answer?

Reply in this structure: Q1 … Q8, each with short bullet points, and the [counted]/[assumption] marker on every point.
