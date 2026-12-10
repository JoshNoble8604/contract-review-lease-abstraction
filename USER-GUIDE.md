# Guide for reviewers and approvers

Contract Review turns a lease PDF into a lease abstract. The AI does the first read; a person
checks what it could not prove and signs it off. This guide is for the people doing that.

## The short version

1. **Upload** a lease PDF (or an amendment, renewal, rider...). Drop it on the page or press
   **Upload a contract**. It takes about a minute per 20 pages; you can close the page meanwhile.
2. **Check** what the app could not prove. Open the contract from **Needs review**. Each section
   that needs you is marked, with the reason.
3. **Approve.** When nothing is left to check, an approver presses **Approve the abstract**.
4. **Download** the **Word abstract** or the **Tango fields** file.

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

The tiles at the top count the same things. A banner at the top shows anything that needs
attention, such as a failed read.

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
**Reopen for changes** takes an approved contract back for editing; **Reject** marks one that
should not be used.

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

## Changing what is read

An admin can add a section (for example a permitted-use clause) or a field, change what a field
means, or take one out, in **Admin controls › Sections and fields**. Contracts read afterwards use
the new version. A contract read before keeps the fields it was read with: choose **Read it again**
to apply the new ones. That reuses the pages already read, so it costs nothing extra.

## Who can do what

| Role | Can |
|---|---|
| Reviewer | upload, check and correct, save, read again |
| Approver | everything a reviewer can, and approve, reject or reopen |
| Admin | everything, delete contracts, manage people in **Admin controls**, and define the sections and fields a lease abstract holds (**Admin controls › Sections and fields**) |

Ask an admin if you cannot open the app or need a different role.
