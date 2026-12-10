Follow-up to my earlier checks on the two Excel downloads: the CyberArk Power BI download and the AGNES entitlements download, both on sheet `Export`. Please answer the questions below. Do not change the files.

## Background

- We want to send weekly password-rotation reminders for the social-media accounts in CyberArk.
- In the CyberArk download, `NAME (Click to open in CyberArk)` usually ends in the personnel number (GPN) of the person the account belongs to, e.g. `PasswordWallet-linkedin.com-<GPN>`.
- `LASTMODIFIEDBY` holds the GPN of the person who last changed the account.
- AGNES has `Identity GPN`, `Email Address`, `Line Manager GPN` and `Line Manager Email Address`.
- The idea: send each reminder to the person who last changed the account, found through AGNES.

Scope: CyberArk rows with `Team` = Social Media and `Deleted` = false.

If you can run Python (pandas), use it and read every ID column as text, keeping leading zeros. Otherwise use Excel filters. Either way, say for each answer how you got it.

## Rules for your answer

- **No personal data**: no names, e-mail addresses or GPNs.
- Give counts and patterns only. Mask numbers as `<GPN>`.
- Mark every statement as **[counted]** or **[assumption]**.

## Questions

**G1. Owner GPN in `NAME`**
- How many in-scope rows have a `NAME` that ends in an 8-digit number? Describe the patterns of the rest, masked.
- For how many rows is that number equal to the number in `SAFE` (`SM-<number>-<suffix>`)?
- How many distinct owner GPNs are there? Do some owners have several accounts? Give the distribution: 1 account, 2–3, more.

**G2. Last modifier**
- How many rows have a `LASTMODIFIEDBY` that is an 8-digit number?
- For how many of them is the modifier the **same person as the owner**, and for how many is it a **different person**?
- How many distinct modifiers are there? How many accounts do the five most active modifiers change? Give counts only.

**G3. Found in AGNES?**

Compare the GPNs with AGNES `Identity GPN` as text, keeping leading zeros. If needed, also try without leading zeros and report that separately.
- How many distinct owner GPNs appear in AGNES? How many of them have at least one row with a non-blank `Email Address`?
- How many distinct modifier GPNs appear in AGNES? How many of them have an e-mail?
- For the modifiers that were found:
  - What is their `PersonaType`?
  - Do they have an active row (`Status` = Active, `VALIDTO` in the future)?
  - Is `Line Manager Email Address` filled in?
- Does one GPN ever have several different e-mail addresses?

**G4. Coverage for the reminder**

Per in-scope account, which recipient would we get under this rule?
- (a) the modifier's e-mail, if the modifier is a GPN with an e-mail;
- (b) otherwise the owner's e-mail;
- (c) otherwise none.

Give the counts for (a), (b) and (c). Also list the reasons for (c) with counts: no GPN, GPN not in AGNES, no e-mail, onboarding user.

**G5. Truncation**

The AGNES download holds the export row limit. Is there a sign that people are missing because of the cap? For example, could owners or modifiers that were not found have been cut off? Suggest the filter for a scoped AGNES download that would contain exactly the people we need, e.g. a list of GPNs.

**G6. Summary**

Three sentences at most:
- Can we reach a person for most accounts this way?
- What is still missing?

Reply in this structure: G1 … G6, each with short bullet points, and the [counted]/[assumption] marker on every point.
