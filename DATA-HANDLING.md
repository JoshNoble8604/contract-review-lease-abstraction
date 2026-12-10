# Data handling: Contract Review (lease abstraction)

Where a lease goes, what is kept, for how long, and who can see it.

## What goes in

A PDF uploaded by a signed-in reviewer: a lease, amendment, renewal, rider or similar. These hold
names, addresses, rents and signatures of the landlord, tenant and guarantors (business data and
some personal data of individuals who sign).

## Where it goes

```
Browser ──upload in 512 KB slices──▶ App (Helix, Tray-hosted)
                                      │ joins, splits into 20-page parts and single pages,
                                      │ stores them; sends Tray a 6-hour download link per part
                                      ▼
                         Tray project "Contracts - Lease Abstraction"
                           DP-READ ──▶ Merlin IDP (OCR; Amazon Textract underneath)
                           CON-READ / CON-EXTRACT ──▶ Merlin AI (the model that sorts pages
                                                       and fills in fields)
                           CON-P leaves the finished review as a Tray file, its link in
                           Tray account storage
                                      ▼
                         App collects the review, the words and the saved readings
                         into its own storage; reviewers work only in the app
```

| Processor | What it receives | Kept there |
|---|---|---|
| App storage (Helix files and key-value store, Tray-hosted, region us1) | The PDF, its parts and single pages, the saved readings (OCR text and word positions), the review, reviewers' decisions, a job record per contract | Until the contract is deleted (by a person or by the retention rule) |
| Tray workflows (5, in one project) | Download links, page text, the review | Execution logs: once log masking is switched on after import (SETUP.md, steps 1.3 and 5.3; Tray does not carry it in the import file), step input and output are masked, so logs show metadata only. Tray account storage: the review link, until the app deletes the contract. Tray temporary files (readings, review): Tray's file expiry |
| Merlin IDP | Each page image (once; a page holding a table a second time) | Under Tray's Merlin IDP terms |
| Merlin AI | Page text, a section at a time | Under Tray's Merlin AI terms |

Nothing is sent anywhere else. No email, Slack or webhook carries lease content; alerts carry only
the file name and status.

## Who can see it

- Only people the app's admins list (Approval policy): admins, approvers and reviewers; everyone
  else is refused. Optionally, a person who corrected a contract cannot also approve it.
- Every decision is recorded with who and when (decisions/<id>.json), and the admin controls keep
  their own history.
- The app reaches Tray through an API Management client used by this app only; its token is held
  by the Tray credential broker and never reaches the app's code.
- Tray users with access to the workspace can see the workflows and (masked) execution logs.

## How long it is kept, and deleting

- **Retention rule** (Approval policy): an approved or rejected contract is deleted that many days
  after the decision, checked hourly. Off (keep until deleted) by default.
- **Deleting a contract** removes its PDFs, parts, pages, saved readings, review, decisions and job
  record from the app, and its keys from Tray account storage.
- Not removed by a delete: Tray's execution history (masked) and Tray's temporary files, which
  follow the workspace's own retention settings.

## Development and testing

- Keep customer documents out of the repo: `.gitignore` excludes PDFs and spreadsheets, CI fails
  if one is tracked, and the tests use invented leases only.
- Accuracy checks (`tools/score.py`) read answer sheets and reviews from outside the repo.

## Your choices

- Who is listed as admin, approver and reviewer (Approval policy).
- How long decided contracts are kept (Approval policy; off by default).
- The Tray workspace's own log and file retention.
