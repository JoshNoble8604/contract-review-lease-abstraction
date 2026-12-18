# Adopting the pipeline in an existing Helix project

The demo repository starts clean. A real project usually does not, so roll the
pipeline out in this order.

## 1. Copy the files

Copy into the project:

```
.github/workflows/security-scan.yml
.github/workflows/deploy-production.yml   (or merge the SECURITY parts into yours)
.github/dependabot.yml
.github/CODEOWNERS
scripts/security/                         (everything)
.semgrep/                                 (helix.yml and helix.ts)
.gitleaks.toml
.semgrepignore                            (remove the demo/scenarios/ line)
osv-scanner.toml
docs/                                     (this guide, the checklist, MAINTAINING.md)
```

Add to `.gitignore`:

```
.security-tools/
security-reports/
__pycache__/
```

Make the Helix CLI an exact devDependency at the same version as
`@trayai/helix-sdk`, which the deploy workflow expects:

```bash
npm install --save-dev --save-exact @trayai/helix-cli@<your @trayai/helix-sdk version>
```

## 2. Run the scan locally and triage

```bash
scripts/security/install-tools.sh
scripts/security/selftest.sh
SECRETS_SCOPE=history scripts/security/scan.sh
```

Expect findings the first time. For each:

- **Secrets.** Rotate it first. A secret that was ever committed is exposed, even if a
  later commit deleted it. Then move it into a Helix authentication
  (`ctx.http.authed(alias)`). Old findings in history keep blocking until you record
  them in a baseline (step 3). A false positive (not a real secret) goes in
  `.gitleaksignore` as its fingerprint, which the run summary shows.
- **Dependencies.** Upgrade to the fixed version shown. If you can't yet, add the
  advisory to `osv-scanner.toml` with a `reason` and an `ignoreUntil` date. The scan
  starts blocking again after that date, so exceptions cannot become permanent by
  accident.
- **Code.** Fix it, or, for a confirmed false positive, add a
  `// nosemgrep: <rule-id>` comment on that line with a short reason. Reviewers see
  these comments in the diff.

## 3. Baseline secrets already in history

Only after every one of them is rotated:

```bash
scripts/security/create-secrets-baseline.sh
```

This writes `.gitleaks-baseline.json`, a redacted list of the existing findings (file,
line, commit, rule; never the secret). The scan then reports only new secrets. Commit
it in a pull request your security owners review.

## 4. Turn on the controls, in this order

1. **Merge the pipeline** with the scan running but not yet required, and watch a few
   pull requests to tune any noise.
2. **Fill in `.github/CODEOWNERS`** with your security owners, so changes to the scan,
   its exceptions and `helix.config.ts` need their review.
3. **Run `demo/setup-github.sh <owner/repo>`.** It requires the **Security scan passed**
   check and code-owner review on `main`, applies them to admins too, and stores the
   deploy token on the `Production` environment.
4. **Turn on Helix deployment approvals** (Organization settings → Deployments →
   Approvals → *Every deployment*) and give approvers
   [the checklist](APPROVER_CHECKLIST.md).
5. **If managers approve in Slack or Teams:**
   - Create a **dedicated GitHub machine account** (or a GitHub App) that only Tray uses,
     give it write access to the repository, and authorise Tray's GitHub authentication
     as that account with only the `repo` scope. Set the repository variable
     `APPROVAL_BOT_LOGIN` to it. Approvals are trusted because only this account can
     write them, so it must never be a person's account, a manager's, or the owner's.
   - Leave `ALLOW_SELF_APPROVAL` unset. It exists only for one-person demos.
   - Set **Alert when an approval workflow fails** as the alerting workflow on each
     Tray approval workflow (Workflow settings → Alerting workflow), so a broken Slack
     or Teams path is reported. Approval keeps working in GitHub meanwhile.
6. **Run `scripts/check-production-readiness.sh`.** It fails on each control above
   that GitHub can confirm, and lists the Helix and Tray settings to confirm by hand.

## 5. Lock down deploys that skip the pipeline

Everything above controls what reaches `main`. It does nothing about someone running
`helix deploy` from a laptop, which goes straight to Helix. Close that:

- **Turn on Deploy access** (Organization settings → Deployments → Deploy access →
  *Limit who can deploy*) and list only the pipeline's API user. Everyone else,
  owners and admins included, is then refused with `DeployerNotAllowed`; restores
  from the dashboard still work. It is organization-wide, so plan it with every team
  that deploys Helix apps. If the page is missing, ask your Tray contact to enable it.
- Limit who has Contributor access to the production workspace. Developers can work
  in a separate development workspace (`helix.config.ts` per target; see
  `helix ci init --strategy staging-on-merge`).
- Until Deploy access is on, Helix approval still catches a laptop deploy (it arrives
  without the pipeline's note); treat any deployment by a person as an exception to
  investigate.

## The deploy token

`TRAY_CLI_TOKEN` belongs to an API user tied to the production workspace. It acts as
that user across the **whole workspace**, not only Helix, so:

- give the API user only the role it needs (Contributor), in the production
  workspace only;
- store it only as the `Production` environment secret (never a repository-wide
  secret, never in a file);
- choose an expiry when you create it (30 days, 90 days or one year) and put the
  rotation date in your calendar: create a new API user token, run
  `gh secret set TRAY_CLI_TOKEN --env Production`, then revoke the old token;
- revoke it immediately if it could have been exposed.
