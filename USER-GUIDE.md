# Guide for reviewers and approvers

Contract Review turns a lease PDF into a lease abstract. The AI does the first read; a person
checks what it could not prove and signs it off. This guide is for the people doing that.

## The short version

1. **Upload** a lease PDF (or an amendment, renewal, rider...). Drop it on the page or press
   **Upload a contract**. It takes about a minute per 20 pages; you can close the page meanwhile.
2. **Check** what the app could not prove. Open the contract from **Needs review**. Each section
   that needs you is marked, with the reason.
3. **Approve.** When nothing is left to check, an approver presses **Approve the abstract**.
4. **Download** the **Word abstract**, the **Tango fields** file, or the **fields (JSON)** file for loading into other systems.

## How to trust what you see

Every value in the abstract comes with the exact words it was read from and the page they are
on. The app only accepts a value if:

- those words really are printed on that page, and
- they actually say the value (the date, the amount, the name).

If either fails, the section waits for you. So a value that is **not** waiting for you has
already been found on the page. Click any value to see where it was read, outlined on the page.

Some values a lease implies but never prints, for example an expiry date worked out from a start
date and a 10-year term, or the dates of each renewal. The app works these out with a fixed rule
(never a guess by the AI) and labels them **worked out**, with how. If you change a value one of
them depends on, the worked-out value is put back in front of you.

## The queue

| Tab | What is in it |
|---|---|
| Needs review | Something needs a person: a value that could not be proved, a required field that is missing, or a page nobody accounted for |
| Ready to approve | Everything checked; waiting for an approver |
| In progress | Still being read |
| Approved / Rejected | Decided |
| Failed | The read did not finish. Open it and press **Read it again** |
| To check | Finished reads nobody has compared with the page yet (see Checking the read) |

The figures at the top count the same things; Failed or stalled counts reads that stopped. The ?
beside a heading explains that part of the screen, and **Tour** in the top bar walks through the
screen (it opens by itself once per visit until you tick "Don't show this").

## Checking a contract

The PDF is on one side, the abstract on the other, section by section (parties, premises, term,
rent, renewal options, deposit, subletting, holdover).
Every section starts closed, with its state on the header (**to check**, **checked**,
**confirmed** or **not in document**). Click a section to open it and show its first page.

- **Correct a value**: type it, or click the right words on the page (or draw a box around them)
  to take the value from there.
- **A section is right as it stands**: press **✓ Correct as it stands**.
- **Rent periods and renewal options**: add or take out rows as the lease needs.
- **Flagged pages**: the app lists pages it could not account for (no text, not sorted, or
  mentioning a section that did not read them). Mark each one when you have looked at it.
- **Save changes** keeps your work; every save is kept with who made it and when (**History**).

A lease must state its parties, the premises' street and city, its term and its base rent; if
any is missing, the contract waits for you. An amendment, rider or renewal only fills in what it
changes, so blanks there are normal.

## Approving

An approver presses **Approve the abstract** once nothing is left to check. If your organisation
has turned on the second-person rule, someone who corrected the contract cannot also approve it.
**Reopen for changes** takes an approved contract back for editing. To stop a contract that cannot
be used, see Rejecting below.

## Rejecting

Reject when the document cannot be abstracted as it is: not when values are wrong (correct those).
**Reject…** asks for a reason and a note saying what is wrong; both are required.

| Reason | Who handles it | What happens next |
|---|---|---|
| Unsigned or a draft | an approver | The agent drafts a request for the signed, dated copy |
| Pages missing or unreadable | an approver | The agent drafts a request for a complete, legible copy |
| A key term is not in the document | an approver | The agent drafts a request for the side letter or schedule that sets it |
| Superseded by a newer version | an approver | The agent drafts a request for the version in force |
| Terms conflict with another document | an admin | The agent drafts a note for the legal team |
| Wrong store or property | an approver | The agent drafts a question for the property team |
| Not a lease document | an approver | File it where it belongs |
| Already on file | an approver | Nothing to do |
| The read is too wrong to correct | an admin | Logged to improve the reading |
| Something else | an approver | Read the note |

An admin can name one person per reason on the Approval policy page (**Who handles rejections**).
The rejected contract waits in that person's **Rejections to resolve** view (also in the sidebar).
They open it, copy the agent's draft and send it themselves (nothing is sent from the app), then
**Mark resolved** with what was done. Reopening a rejected contract withdraws its rejection.

Every rejection is kept in a log. Metrics shows the reasons and the notes on reads too wrong to
correct, and **Download the log (CSV)** gives every rejection with its note and resolution.

## Reading it again

**Read it again** re-runs the AI on the contract. It reuses the text already read from the pages,
so it is quick and does not use any OCR allowance. Use it after a failed read, or when your
administrator has improved the app's rules.

## What to expect

- On the lease documents it was measured on, about 85% of fields were right before any person
  checked them. A value the app cannot prove on the page is held for you, not passed.
- The AI can give slightly different answers if a contract is read again; anything it cannot
  prove still waits for you.
- Text is copied as printed: "MD" stays "MD", not "Maryland".
- Scans are read by OCR, so handwriting and very poor scans may need more correcting.
- One PDF can be up to 100 MB.

## Checking the read (measuring accuracy)

**Check the read** (on any finished contract, or every contract in the **To check** tab) shows each
value as the AI read it, whatever has been decided. Correct what the page says differently, clear a
value the page does not state, then **Save check** (**Save and next** in the To check tab). A check
changes nothing on the contract; it is how **Metrics** measures accuracy, including on contracts
nothing held for review.

## Metrics

**Metrics** shows how the reading is doing over the last 30 or 90 days: the share of contracts
read with nothing held, values right as read, which fields people correct most, why contracts were
held, week by week and by document type.

## Changing what is read

On the **Fields** page a fields editor or an admin can:

- give a built-in field the name your team uses, or add guidance on where your contracts state it
  (what the AI is already told is shown in grey and kept);
- hide a built-in field nothing needs (not one a lease must state or a worked-out date uses);
- add fields of their own (text, number, date, amount, yes or no, or a clause), in a built-in
  section or a section of their own, such as permitted use.

Contracts read afterwards use the new version. A contract read before keeps the fields it was read with: choose **Read it again**
to apply the new ones. That reuses the pages already read, so it costs nothing extra.

## Who can do what

| Role | Can |
|---|---|
| Reviewer | upload, check and correct, save, read again |
| Approver | everything a reviewer can, and approve, reject, reopen and resolve rejections |
| Fields editor | change the sections and fields on the **Fields** page |
| Admin | everything, delete contracts, change the **Approval policy**, and see the audit log (on the Approval policy page) |

Roles are given on the app's **Access Control** tab in Helix; the Approval policy page shows who
holds which. If the app says you don't have a role, send an admin the user id it shows you.
