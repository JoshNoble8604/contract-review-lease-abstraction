# Approving a production deployment in Helix

For the people listed as approvers. With deployment approvals set to **Every
deployment**, a new build of the app is not live until one of you approves it in the
project's **Deployments** tab (or from the "Approval needed" email).

The approval is the last control before production. The pipeline's note is helpful
evidence, but anyone can type a note, so check it rather than trust it.

## Before you click "Approve and go live"

1. **Read the note.** A deployment from the pipeline says:
   `Security scan passed. Commit <sha>, pipeline run <link>`.
   - **No note, or a different note?** The deployment did not come through the
     pipeline, for example someone ran `helix deploy` on their own machine. **Deny it**
     and ask them to merge through a pull request, unless it is an agreed emergency
     (see below).
2. **Open the pipeline run link.** Check that:
   - it is a run of **Deploy production** in your repository (not a fork or another
     repository);
   - the **Security scan passed** job and the **deploy** job are both green;
   - the commit shown in the run matches the commit in the note.
3. **Know what is shipping.** From the run, open the commit or the merged pull
   request. Was it reviewed? Does the change match what you expected to release?
4. **Check the reason Helix gives.** If the deployment also needs approval because of
   **new authentications**, confirm the new authentication is expected and scoped to
   what the app needs. Any member of a shared workspace can use its stored
   authentications.
5. **Approve or deny.** A message is optional when approving and required when
   denying, so say what has to change. Both take effect immediately.

## Things that should make you stop

- The run link points to a different repository, or the commit does not match.
- The scan job was skipped, cancelled or re-run with changes to `scripts/security/`,
  `.semgrep/`, `.gitleaksignore`, `.gitleaks-baseline.json` or `osv-scanner.toml` that
  your security owners did not review.
- A deployment you were not expecting, especially outside working hours.

## Emergency changes

If a fix must go out without the pipeline (for example GitHub Actions is down), agree
it with a second approver and record who deployed what and why. Run `scripts/security/scan.sh` locally before deploying, and merge the same
change through a pull request afterwards so the scan runs on it.

## Not approving your own work

Organization owners and admins can approve their own deployments; workspace approvers
cannot. As a habit, have someone other than the author approve.
