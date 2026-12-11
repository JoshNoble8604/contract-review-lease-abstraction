import { defineConfig } from "@trayai/helix-sdk";

// Contract review: lease abstraction. See SETUP.md to connect it to your Tray workspace.
//
// The pipeline is entirely Tray: the project imported from kit/contracts.tray.json reads each PDF
// and checks every value against its page. This app uploads the PDF, asks Tray to read it through
// CON-API, and gives reviewers the queue, the abstract and the exports.
export default defineConfig({
  name: "contract-review",
  title: "Contract Review",
  description: "Reads lease documents, abstracts the parties, premises, term, rent, options, deposit and key clauses with every value checked against the page it came from, and gives reviewers a queue to correct and approve each abstract before it goes to Tango.",
  // Set with: helix workspace set <your Tray workspace id>
  workspaceId: "",
  region: "us1",
  // Added by the CLI, never by hand:
  //   helix auth add contractsapi <id>  an HTTP Bearer Token authentication holding the Tray
  //                                     project's API Management client token (required);
  //   helix auth add trayapi <id>       an HTTP Bearer Token authentication holding a Tray API
  //                                     token (lists who holds which role on Approval policy).
  // Helix platform roles, given to people on the project's Access Control tab (lib/policy.ts says
  // what each may do; every contract route needs one).
  roles: {
    reviewer: "Reviewer",
    approver: "Approver",
    fields_editor: "Fields editor",
    admin: "Admin",
  },
  authentications: {},
  config: {
    // https://<Tray project id>-api.trayapp.io/contracts-api, once the Tray project is imported.
    contractsApiUrl: "",
    // Tray user ids (comma-separated) who may always do everything and repair the Approval policy.
    admins: "",
    // This app's Helix project id (after the first deploy), to list who holds which role.
    helixProjectId: "",
    // Merlin IDP pages the workspace may read a month; alerts at 80% and 100%.
    merlinMonthlyPages: "1000",
    // Your Tray workspace id.
    workspaceId: "",
  },
});
