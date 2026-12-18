# Maintaining the pipeline

Name an owner (usually the security team or platform team) for these tasks. All of
them are pull requests, reviewed through CODEOWNERS.

| Task | How often | How |
|---|---|---|
| GitHub Actions and npm updates | Weekly, automatic | Dependabot opens pull requests; review and merge |
| Upkeep report | Weekly, automatic | `security-upkeep.yml` keeps one issue, "Security pipeline upkeep", listing exceptions that expire within 14 days and scanner releases at least 7 days old. It closes the issue when nothing is due |
| Scanner upgrades | When the upkeep issue lists one | Below |
| Semgrep rules update | Monthly, with the scanner upgrade | Below |
| Expiring dependency exceptions | When the upkeep issue lists one (14 days ahead) | Upgrade the package, or renew the entry in `osv-scanner.toml` with a new reason and date |
| Helix CLI and SDK | With each Helix upgrade | Bump both in `package.json` to the same exact version, in one pull request |
| Approval workflows drift | Weekly, automatic | `approval-workflows-drift.yml` re-exports the Tray approval project and opens an issue if it no longer matches `approvals/tray/`. Commit an intended change through a pull request; undo an unintended one in Tray |
| Deploy token rotation | Before it expires | See "The deploy token" in [ADOPTING.md](ADOPTING.md) |
| Scanner toolchain advisories | When the self-test reports them | Below |

## Upgrading a scanner

1. Pick a release at least 7 days old (matching the 7-day minimum release age Helix
   applies to npm packages).
2. Change its version in `scripts/security/versions.env`.
3. For Semgrep, regenerate the hash-locked requirements as well:

   ```bash
   echo "semgrep==<version>" | uv pip compile - --universal --python-version 3.11 \
     --override scripts/security/semgrep-overrides.txt \
     --generate-hashes --exclude-newer "$(date -v-7d +%Y-%m-%d 2>/dev/null || date -d '7 days ago' +%Y-%m-%d)" \
     --no-header -o scripts/security/semgrep-requirements.txt
   ```

   `semgrep-overrides.txt` lifts Semgrep's own pins on libraries with published
   advisories. After regenerating, drop any line Semgrep's new pin already satisfies.

   For zizmor, replace the version and the hashes in
   `scripts/security/zizmor-requirements.txt` with the new release's macOS and Linux
   (x86_64 and arm64) wheel hashes from `https://pypi.org/pypi/zizmor/<version>/json`.
   A new zizmor release can add audits; fix or review what it reports before merging.

4. Run `scripts/security/install-tools.sh && scripts/security/selftest.sh &&
   scripts/security/scan.sh` and open a pull request. The pipeline installs and tests
   the new version before it is merged.

Gitleaks and OSV-Scanner downloads are checked against the checksums in each release,
so a tampered download fails the install rather than running.

## Updating the Semgrep rules

The code scan uses the JavaScript and TypeScript **security** rules from
[semgrep/semgrep-rules](https://github.com/semgrep/semgrep-rules) at the commit in
`SEMGREP_RULES_COMMIT`. Rules never change underneath you: they change only when that
commit does. To update, pick a commit on the default branch at least 7 days old,
change `SEMGREP_RULES_COMMIT`, and run the scan. New rules can add findings, so
merge the update when the pull request is clean or the new findings are triaged.

The rules are under the Semgrep Rules License v1.0 (internal use permitted). They are
downloaded at install time and not stored in this repository.

## Adding or changing Helix rules

Rules live in `.semgrep/helix.yml`, and their tests in `.semgrep/helix.ts`. For every
rule, add at least one `// ruleid:` line (bad code that must match) and one `// ok:`
line (similar, safe code that must not). `scripts/security/selftest.sh` runs them, and
CI runs it on every pull request.

Known limit: the Helix rules follow request input within one file. Input passed to a
helper in another file (for example `functions/_shared/`) and used there is not
traced. Code review, and keeping risky calls such as `sql.raw` out of shared helpers,
cover that gap.

## Scanner toolchain advisories

The deploy gate checks the app's dependencies, not the scanners' own, because those
are not deployed with the app. The self-test still reports the scanners' advisories
(informational) on every run. At the time of writing, Semgrep pins `mcp==1.29.0`,
which has High advisories affecting Semgrep's MCP server mode. The pipeline never runs
that mode. Recheck when upgrading Semgrep.
