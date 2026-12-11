# Runbook

How Contract Review runs, how to look after it, and how to change it. Setting it up: `SETUP.md`.

## How it runs

```
Browser ─512 KB slices─▶ /upload ─▶ /start: join, split into ≤20-page parts and single pages,
                                     store them, a download link per part
                                     ─▶ CON-API "contract" (replies at once)
                                                     │
                                                     ▼
CON-P ─ for each part ─▶ CON-READ: DP-READ (Merlin IDP OCR, or the saved reading), lay out
      │                  pages, Merlin AI tags each page with lease sections and a document type
      ├ group pages into sections: at most 12 pages from at most 3 parts per section (the rest
      │ flagged); parties always gets the first two pages and the signature pages
      ├ pages that hold a table are read again with Merlin IDP's table recognition
      ├ for each section ─▶ CON-EXTRACT: Merlin AI fills in its fields; every value checked
      │                    against its page
      ├ document checks: work out implied dates and amounts, required fields, flagged pages
      └ write the review and leave its link for the app
Every minute the app's collector asks CON-API "contract_status" for contracts still being read
and copies a finished review, the page words and the saved readings into the app's stores.
```

The app splits the PDF because Merlin IDP reads at most 20 pages per call and Tray cannot split a
PDF. Saved readings (the OCR output of each part) are kept with the contract, so **Read it again**
uses no Merlin IDP pages; only a change to the OCR itself needs a fresh read (`fresh_ocr` on
`POST /job/<id>/retry`).

## The fields and the checks

An admin changes the fields from the app's **Fields** page.
The built-in sections and fields (`lib/fields.ts`) stay as built: an admin can give a field another
name, add guidance for the AI (kept beside the built-in description), and hide a field only when
nothing needs it (not required, not worked out, not read by a worked-out rule:
`RULE_INPUTS` in `lib/schema.ts`, kept in step with CON-P's check by a test). They can add fields of
their own, and sections of their own with what a page about one states (that sorts the pages).
Saving makes a new version, checked first. If the saved settings ever fail their check, every new
contract is read with the built-in fields and every section is held for a person, with a red banner,
until an admin saves the fields again. Contracts read from then on use it; one already read
keeps the version it was read with until someone chooses **Read it again**, which reuses the saved
OCR and spends no OCR pages. Every version is kept, and any can be started from again. The
worked-out rules (expiry, rent period ends, renewal and notice dates, currency) belong to the
built-in fields with those keys and cannot be edited; a new field is read from the page only.

`lib/fields.ts` is the built-in list (version 0), used until an admin saves a version. After
changing the built-in list, run `node tools/sync.mjs` (it copies the list into the Tray step that needs
it) and `node tools/update-kit.mjs`.

A value passes only when its quote is printed word for word on its page, the quote prints the
value (dates in any common format, read both day/month and month/day; amounts; text), and it was
not guessed (except fields marked `inferable`, such as currency). Values a lease implies but does
not print (expiry from commencement plus term, rent period ends, renewal and notice dates) are
worked out by a script from values that passed, fill only empty fields, and are marked worked out.

A lease must state its parties, premises street and city, term and base rent; an amendment,
rider or renewal fills only what it states. Pages are flagged when they could not be read, have no
text, were not sorted, or carry words for a section that did not read them.

Rules worth knowing when reading results:

| Rule | Where |
|---|---|
| A blank attached form (memorandum of lease, estoppel) states nothing through its labels; words typed into it do | CON-READ.sort-prompt.txt, CON-EXTRACT.prompt.txt |
| Landlord and tenant are the legal name only, without the entity description | lib/fields.ts |
| Term end is the initial term's end, not a final expiry counting renewals | lib/fields.ts |
| A printed renewal date wins over a worked-out one | lib/fields.ts |
| A schedule item overrides the clause that refers to it; an area stated in the text beats a plan | CON-EXTRACT.prompt.txt |
| A garbled OCR date (a day printed "3th") fails its check and is settled from other dates in the lease | CON-EXTRACT.check-step.js, CON-EXTRACT.prompt.txt |
| A guessed currency follows the premises' country | CON-P.check-step.js |

## Day to day

- **The queue** leads with contracts that need a person and why. Reviewers correct, confirm and
  save; an approver approves once nothing is open; then download the Word abstract or Tango CSV.
- **Alerts** are logged once each as errors (the app shows no banners; failed and stalled
  contracts are counted in the Failed or stalled figure): a contract that
  failed (for 7 days, or until decided or read again), one that stalled, and Merlin IDP pages at
  80% and 100% of `merlinMonthlyPages`. Read them with `helix logs --errors --since 1d`.
- **Retention**: Approval policy can delete decided contracts after a number of days (checked
  hourly). Uploads that never became a contract are removed after a day.

## When something goes wrong

| Symptom | What to do |
|---|---|
| A contract failed | Open it and **Read it again** (no OCR pages). If it fails again: `helix logs --errors --since 1d`, then the CON-P execution in Tray for that job id (`<job id>`, or `<job id>-a<attempt>` after a retry). Step data is masked; the error message is not |
| Stalled | Usually Tray retrying a storage step, which can take minutes. Wait, or read it again |
| Upload refused | Over 100 MB, or not a PDF. Split the PDF and upload each part |
| Merlin IDP allowance reached | Ask Tray for a higher allowance. Reading contracts again still works |
| "The app is locked" | The approval policy failed its check: one of the `admins` in `helix.config.ts` opens **Approval policy** and saves it |
| "You don't have a role in this app yet" | Give the person a role on the app's **Access Control** tab in Helix; it applies on their next request |
| Approval policy says "Helix could not be read" | The `trayapi` authentication is missing or its token expired; roles still work, only the list and the owner check need it |
| "Every new contract is held for review" | The saved field settings failed their check: an admin opens **Fields** and saves |
| Nothing is collected | Check the `contractsapi` authentication still holds a valid client token (API Management → clients). To rotate: create a new client, update the authentication |

## Changing the pipeline

Every Tray script and prompt lives in `tray/` and is the exact text of a step; `tray/manifest.tsv`
lists which file is which step. To change one:

1. Edit the file. Never write the Tray placeholder opener (a dollar-dot in braces) in a
   `tray/*.js` file, even in a comment: Tray fills it in and the step fails.
2. Add or update a test in `tests/pipeline.test.ts` and run `npm test`. Tests use invented
   leases only; never put a customer document in the repo.
3. `node tools/update-kit.mjs` so the import file matches.
4. Put the change into Tray: paste the file's whole text into that step's property (the
   manifest names the workflow, step and property), or import the updated
   `kit/contracts.tray.json` as a new project and point `contractsApiUrl` at it.
5. Commit. CI checks the step files, the import file, the build and the tests.

App changes (`app/`, `functions/`, `lib/`): `npm test`, `npm run build`, then
`helix deploy --wait`.

## Measuring accuracy

In the app: reviewers check reads (the **To check** tab, **Check the read**); **Metrics** scores
the reads against those checks and against what reviewers corrected. Each check is a file of its own
(`checks/<id>/<time>.json`) and never edited.

## Rejections

A rejection needs a reason (`lib/rejections.ts`) and a note of at least 10 characters. Each one is
written to `rejections/<id>.json` and to the log in KV (`rejections`, newest 2,000), and the job
carries `rejection: { code, status, owner }` for the queue. It goes to the person named for its
reason in the policy (`reject_owners`), otherwise to any approver (any admin for "terms conflict"
and "read too wrong"). Only they, or an admin, can resolve it, with a note. Reopening withdraws it.

The draft: the app calls CON-API `contract_rejected` (POST `/rejection/draft`, also sent right
after a reject). CON-API's sixth branch writes a brief (script-2), asks the model for a short
message (merlin-generation-2), checks it is JSON with a subject and body (script-3) and replies.
Nothing is sent from Tray. A failed draft is kept on the rejection with the error; "Draft again"
retries. Cost: one model call per draft, no OCR pages.

For improving the reading, use Metrics → **Download the log (CSV)**; the `about_the_read` column
marks "The read is too wrong to correct" rejections.

## The audit log

Every upload, decision, check, re-read, delete, settings save and refused request is an event,
written once to `events/<day>/` and never edited, each carrying the hash of the one before it.
Admins see it, with a CSV download, at the bottom of **Approval policy**; a removed or altered event
is reported there.

## Scoring against an answer sheet

`tools/score.py` scores reviews against a labelled answer sheet (one row per document, one column
per field) and lists every miss with the words the app read it from:

```
python3 -I tools/score.py answers.xlsx reviews/ --text pages/ --out report.md --json scores.json
```

`reviews/` holds each contract's review (`GET /job/<id>`'s `review`), named with its document
number. Keep answer sheets, reviews and reports out of the repo: they hold customer data. Because
the AI varies by about one field per contract between runs, compare averages over several
documents rather than single fields.

## Limits

- 100 MB per PDF (a 400-page, 105 MB scan uploads in about 90 s and is split and stored in about
  85 s; larger files run out of memory). Up to 4,000 pages per contract.
- A section reads at most 12 pages, from at most 3 parts; more is flagged for a person.
- Text values are copied as printed; the Tango export does not map them to Tango's lists.
