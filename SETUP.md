# Setting it up in your Tray workspace

About an hour. You need:

- A Tray workspace with Merlin IDP and Merlin AI available, and permission to import projects,
  create API Management clients and create authentications.
- Access to Tray Helix, and the `helix` CLI installed and signed in (`helix login`).
- Node.js 24.19 or later (`.nvmrc`), and git.

The system has two halves: a **Tray project** that reads the PDFs (five workflows, imported from
`kit/contracts.tray.json`), and the **app** (this repo, deployed to Helix) that people use.
The app calls the Tray project through one API Management operation.

## 1. Import the Tray project

1. In Tray, open your workspace, then **Projects → Import**, and choose
   `kit/contracts.tray.json`. This creates the project **Contracts - Lease Abstraction** with
   five workflows and the API operation **POST /contracts-api**:

   | Workflow | What it does |
   |---|---|
   | Contracts - Review app connection (CON-API) | The app's way in: start a contract, ask for its status, forget it |
   | Contracts - Review a contract (CON-P) | Runs one contract end to end |
   | Contracts - Read and sort one part (CON-READ) | Reads up to 20 pages and tags each page with its lease sections |
   | Contracts - Fill in one section (CON-EXTRACT) | Fills in one section's fields from its pages and checks them |
   | Contracts - Read a PDF's pages (DP-READ) | OCR with Merlin IDP, or returns a saved reading |

2. **Enable** all five workflows (each row's ⋯ menu).
3. **Mask the logs, before any real lease is read.** In each of the five workflows, open every
   step's ⋯ menu and choose **Mask log data** (the menu then offers "Unmask log data").
   The steps carry lease text, and masked steps keep it out of Tray's execution logs.
   Tray does not carry this setting in the import file, so a fresh import logs everything
   until you do it, and it must be done again after any re-import.
   You check it in step 5.
4. Note the project's id: the UUID in the project's URL (`.../projects/<project id>/...`).

## 2. Give the app a key to the Tray project

1. In the project, open **API Management**, create a **client** for the app, and give it a role
   that may call **POST /contracts-api**. The client's token is shown once: copy it.
2. In **Authentications**, create a new **HTTP Bearer Token** authentication and paste the token.
   Name it, for example, "Contract Review app". Note its id (the UUID in its URL, or from
   `helix auth list` once it is visible to your workspace).

## 3. Configure the app

```
git clone <this repo> && cd <repo>
npm ci
npm test                                   # everything should pass
helix workspace set <your Tray workspace id>
helix auth add contractsapi <authentication id from step 2>
```

Then edit `config` in `helix.config.ts`:

| Value | Set it to |
|---|---|
| `contractsApiUrl` | `https://<project id>-api.trayapp.io/contracts-api` |
| `admins` | Your Tray user id (comma-separated for several). These people can always do everything, and repair the Approval policy |
| `merlinMonthlyPages` | Your Merlin IDP pages per month (1,000 by default); the app alerts at 80% and 100% |
| `workspaceId` | Your Tray workspace id (the same as above) |

Use the CLI for ids at the top of the file (`helix workspace set`, `helix auth add`); edit only
`config` by hand.

## 4. Deploy

```
helix deploy --wait
```

The first deploy creates the Helix project and writes its `projectId` into `helix.config.ts`, and
prints the app's address. Commit that change.

Then set `helixProjectId` in `config` to that project id, create another HTTP Bearer Token
authentication holding a Tray API token, `helix auth add trayapi <its id>`, and deploy again. The
Approval policy page uses it to list who holds which role, and to give rejection reasons only to
approvers and admins. Without it the page says Helix could not be read, and roles still work.

## 5. First run

1. Give people their roles on the Helix project's **Access Control** tab: Reviewer, Approver,
   Fields editor or Admin (declared in `helix.config.ts`; a change applies on their next request).
   Give yourself Admin too: the `admins` from step 3 can always use the app, but the platform only
   lets in people holding a role. Then open **Approval policy**: optionally require a second
   person to approve, set how long decided contracts are kept, and who handles each rejection.
2. Upload a short test document that is not a customer lease. It is read in about a minute per
   20 pages. The queue shows it as **Needs review** when done.
3. **Check the masking.** In Tray, open that run's execution log for each workflow (CON-READ and
   CON-EXTRACT are the ones with the most text) and confirm the steps show as masked, not the
   page text. Fix any step that is not before reading a real lease.
4. If it fails, see "When something goes wrong" in `RUNBOOK.md`.

## Keeping it in git

Fork or clone this repo into your own organisation. CI (`.github/workflows/ci.yml`) runs the
checks on every push. Deploying is done from a signed-in machine with `helix deploy` (or set up
`helix ci init` for deploys from CI).
