Follow-up to my earlier checks on two Excel downloads, both on sheet `Export`: the CyberArk Power BI download and the AGNES entitlements download. I now have a candidate join key and want to know how many accounts it really connects. Do not change the files.

## Background

- CyberArk `SAFE` looks like `SM-<key>-<suffix>`. The key is a personnel number (`SM-<GPN>-OZM`) or a text label (`SM-<LABEL>-OZM`, `SM-<LABEL_WITH_UNDERSCORES>-OZM`).
- AGNES `AccessRightName` looks like `<key>_PWADM`, with the same number or label (`<GPN>_PWADM`, `<LABEL_WITH_UNDERSCORES>_PWADM`).
- The idea: `<key>` is the same on both sides, and the people holding the `_PWADM` entitlement are the Access Admins of that safe.

Scope: CyberArk rows with `Team` = Social Media and `Deleted` = false. AGNES rows whose `AccessRightName` ends in `_PWADM` (ignore case and surrounding spaces). The AGNES download was already filtered before the export: `AccessRightName` contains `_PWADM`. It is **not** filtered on `Status`, so it still holds obsolete and pending rows. The report itself also filtered on `IsRowLatest` = 1.

Both files can end with a footer note in column A (`Applied filters: ...`). It is not a data row: leave it out of every count, but quote it in J1.

Use Python (pandas) if you can, and read every ID column as text, keeping leading zeros.

## How to build the key

- **CyberArk:** remove `SM-` at the start and the last `-<suffix>` at the end. Do not simply split at every dash: a label may contain dashes itself.
- **AGNES:** remove `_PWADM` at the end.
- **Compare in three passes** and report each one separately:
  1. exact, as text;
  2. upper case, with spaces, `_` and `-` treated as the same character;
  3. numbers only: without leading zeros.
- Do not count similar names as a match. List them under J3.

## Rules for your answer

- **No personal data**: no names, e-mail addresses or GPNs. Mask numbers as `<GPN>`. Text labels of communities may be shown.
- Mark every statement as **[counted]** or **[assumption]**.

## Questions

**J1. Is the AGNES file usable?**
- How many rows does it have? Does it warn that rows were omitted?
- How many rows and how many distinct `AccessRightName` values end in `_PWADM`?
- Which `Status` values occur, and how many rows does each have?
- Is this the current state or a change log? Count the combinations of person and entitlement that have both an Active row and a row with another status. For those, is the Active row the newest one by `UpdateDate`?
- If there are no `_PWADM` rows, stop here and say so: the download does not contain these entitlements.

**J2. Match rate**
- How many distinct safes and how many accounts are in scope? Split them into number safes and text-label safes.
- How many safes and accounts match in pass 1, and how many more in pass 2 and pass 3? Keep the same split.
- Does one safe ever match several `_PWADM` entitlements, or one entitlement several safes?

**J3. What does not match?**
- List the text-label safes without a match, and the text-label `_PWADM` entitlements without a match.
- Are there likely pairs, e.g. a different spelling or abbreviation? List them as [assumption].
- How many number safes have no match?

**J4. Who would get the reminder?**

For the matched safes, use only AGNES rows with `Status` = Active, `VALIDFROM` not in the future and `VALIDTO` in the future.
- How many different people hold the entitlement per safe? Give the distribution: 0, 1, 2–3, 4 or more.
- Does the same person appear more than once for the same entitlement? If so, do the rows differ in `VALIDTO` or `UpdateDate`? Count each person once.
- How many matched safes have at least one person with a non-blank `Email Address`?
- Which `PersonaType` values occur? How many holders are technical identities?
- For number safes: is the person whose GPN is in the safe name also a holder of the entitlement? In how many cases is the holder only someone else?

**J5. Result**

One table, in accounts:
- reachable: matched, with at least one active person with an e-mail;
- matched, but nobody reachable;
- not matched.

Then three sentences at most: is the key good enough, and what is still missing?

Reply in this structure: J1 … J5, with short bullet points.
