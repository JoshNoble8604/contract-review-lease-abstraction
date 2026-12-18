# Contract Review: lease abstraction

Reads a lease document (a lease, or an amendment, renewal, sublease, assignment, termination or
notice about one), abstracts it section by section, checks every value against the page it came
from, and gives reviewers a queue to correct and approve each abstract, then export it as a Word
lease abstract or as a Tango load file.

Nothing the AI reads is trusted until it is found on the page. Every value comes with the words
it was read from. Those words must be printed on the page, and they must print the value: the
date, the amount, or the text itself. A section with any value that fails, and every page that
cannot be accounted for, waits for a person.

Reviewers and approvers: start with `USER-GUIDE.md`.

```mermaid
flowchart LR
  A[Reviewer uploads a lease PDF] --> B[OCR reads every page<br/>Merlin IDP]
  B --> C[AI sorts the pages<br/>into lease sections]
  C --> D[AI fills in each section<br/>from its own pages]
  D --> E{Every value found<br/>on its page?}
  E -- yes --> F[Ready to approve]
  E -- no --> G[Needs review:<br/>a person checks it]
  G --> F
  F --> H[Approver signs off]
  H --> I[Word abstract, Tango file<br/>and JSON]
```

## What it abstracts

The "In Document" fields of the Tango lease data points: the set the proof of concept's answer
key covered, built in as `lib/fields.ts`. Each field names its Tango tab and field. Admins rename fields,
add guidance, hide fields nothing needs, and add fields and sections of their own on the app's
**Fields** page, without touching code; the built-in fields stay as built. Each saved version is
kept, and a contract is read again with it at no OCR cost.

| Section | Fields |
|---|---|
| Document and parties | document type, agreement date (Lease Execution), tenant (Entity), landlord name, notice address, email, phone |
| Premises | located in, street, unit, city, county, state, zip, country, rentable area, area measure, area comments |
| Term | commencement date (Rent Commencement), expiration date (Current Term End), term length |
| Base rent (one row per period) | from, to, annual amount, amount per payment, frequency, due day, currency, rent clause |
| Renewal options (one row per option) | start, end, length and unit, notice period, first notice, option party, landlord to provide, auto renewal, rolling, clause |
| Security deposit | amount, currency, effective from and to, clause |
| Subletting and assignment | in the document, section, clause word for word |
| Holdover | in the document, section, clause word for word |

A lease must state its parties, the premises' street and city, its term and its base rent. A lease
missing any of these waits for a person. An amendment or a notice states only what it changes,
and is not asked for the rest.

## How it works

1. **Upload.** A reviewer drops a PDF (up to 100 MB) on the app. It is sent in small pieces,
   split into parts of up to 20 pages, and kept in the app's private file store.
2. **Read.** A Tray workflow reads every page (OCR), and Merlin AI tags each page with the
   lease sections it states. Each section's pages are then filled in field by field, each value
   with the words it was read from, and checked against the page:
   - the quoted words are printed on the page (a quote may run over a line or page break);
   - a date is printed in the quote, in any common form; numeric dates are read day/month and
     month/day both, as leases come from several countries;
   - an amount or area is printed in the quote;
   - a choice is one of its options. Values the lease implies but does not print (an expiry
     date counted from a commencement date and a term, renewal and notice dates, a rent period's
     end) are worked out by a script, never by the AI, and marked as worked out.
   - pages that hold a table are read a second time with table recognition, and only those.
3. **Review.** The queue leads with the contracts that need a person, and why. A reviewer sees
   the PDF beside the abstract, with every value outlined where it was read. They correct a value
   by typing it, or by clicking or boxing it on the page. They add or take out rent periods and
   options, confirm sections, and settle each flagged page.
4. **Approve and export.** An approver approves the abstract once nothing is open. The Word lease
   abstract and the Tango CSV (one line per field, under its Tango tab and field name, with page
   and status) download from the contract, and so does a JSON file of every field. Approving
   also keeps that JSON with the contract, for downstream systems to fetch from
   `GET /job/<id>/abstract`.

## People and permissions

Roles are Helix roles: an admin gives each person one on the app's **Access Control** tab in
Helix, with no redeploy. Someone who can open the app but holds no role is refused by every route.

| Role | May |
|------|-----|
| Reviewer | open contracts, upload, correct and save, read a file again |
| Approver | everything a reviewer does, and approve, reject, reopen and resolve rejections |
| Fields editor | change the sections and fields (Fields page) |
| Admin | everything, delete contracts, change the Approval policy |

On the **Approval policy** page: optionally a second person approves, decided contracts can be
deleted after a set number of days, and each rejection reason can go to a named person. Every save
is kept with who, when and what changed, and the admins in `config.admins` can always repair it (they too need one of
the roles to get into the app).

## Data handling

Lease documents stay in the app's own stores and the Tray project that reads them; nothing is sent
anywhere else. Tray step logs are masked for every step that carries document text. Deleting a
contract, or the retention rule, removes it everywhere. Details: `DATA-HANDLING.md`.

## Setting it up

`SETUP.md` stands it up in your own Tray workspace: import the Tray project, connect the app,
deploy. `RUNBOOK.md` covers running it day to day, alerts, and changing the pipeline.

## Commands

| Command | What it does |
|---------|--------------|
| `npm ci` | install (Node 24.19 or later, see `.nvmrc`) |
| `npm test` | the rules, the pipeline step scripts and every endpoint, on an in-memory platform |
| `npm run build` | typecheck and build the app |
| `node tools/sync.mjs` | after changing `lib/fields.ts` or the field check: copy them where Tray and the app need them |
| `node tools/update-kit.mjs` | copy `tray/` scripts and prompts into `kit/contracts.tray.json`, the Tray project to import |
| `helix dev` | the app locally |
| `helix deploy --wait` | deploy, and wait for the rollout |
| `scripts/security/install-tools.sh` then `scripts/security/scan.sh` | the pre-deploy security scan: secrets, dependencies, code and workflows (GitHub runs it on every pull request and before each deploy; see docs/security/ADOPTING.md) |

## Limits

- One PDF up to 100 MB (about 400 scanned pages). A section reads at most 12 pages; more than
  that holds it for a person.
- Text values are copied as printed ("MD", not "Maryland"). The Tango export does not map them
  to Tango's controlled lists.
- Scanned pages are read by OCR. Handwritten changes and non-English leases are read only as
  well as the OCR reads them.
- Merlin IDP's monthly page allowance applies (1,000 pages on the default plan). Reading a
  contract again reuses its saved page text and uses no pages.
