# Repository review agent

## Review rules

Prefer correctness, tenant isolation and public API compatibility. Explain the concrete impact of each finding and identify a changed file and line. Skip style-only nits, translations, pure digest bumps and tests that preserve boundary checks. Flag documentation that promises behavior the implementation does not provide.

- Resolve tenant, user and principal identity on the server. Check tenant context on SQL and row-level security for new tenant tables.
- Authorize retrieved candidates through `rehydrateAuthorizedRecallCandidates`. Parse uploaded or fetched content in the isolated extraction workers. Route file writes through `PathWriter` or `openPathWriter` and preserve existing versions.
- Add remediation guidance for new `/v2` errors. Each MCP tool maps to one `/v2` request. Keep generated SDK types aligned with OpenAPI.
- Place new engine directories in `scripts/architecture/modules.json`, respect import boundaries and preserve released migrations. Register new configuration in `docs/environment-variables.json` and run `pnpm env:reference`.
- Flag credentials in source or logs without quoting their values. Refer sensitive reports to `SECURITY.md`. Public API and data model changes follow `.github/GOVERNANCE.md`.
- For issues, suggest one existing `type/*` and the applicable `area/*` labels. Ask for missing details when needed. A maintainer decides labels and priority.

## Installation

1. Register a GitHub App owned by the organization and install it on `mirabase/mirabase` only. Grant repository Issues **Read and write** and Pull requests **Read**. In this workflow the App never approves, merges or labels; it only posts comments. Two maintenance workflows use the same App with more permissions ([Dependency maintenance](#dependency-maintenance)); each token is issued with only the permissions its workflow needs. Actions receives the events, so disable the App webhook. The App's **General** page provides its App ID and **Generate a private key** button. [Open the prefilled registration form](https://github.com/organizations/mirabase/settings/apps/new?name=Mirabase%20Repository%20Agent&url=https%3A%2F%2Fgithub.com%2Fmirabase%2Fmirabase&public=false&webhook_active=false&issues=write&pull_requests=read)
2. Under the repository's **Settings → Secrets and variables → Actions → Secrets**, create `REVIEW_APP_ID`, `REVIEW_APP_PRIVATE_KEY` (the complete PEM), and `CODEX_CLOUD_ACCESS_TOKEN`. Use a dedicated Codex access token with access to the target Codex Cloud environment. The pinned Codex CLI logs in with `--with-access-token`.
3. Connect the Codex Cloud environment to this repository. Its name defaults to `mirabase`. To select an environment ID or different name, add the repository Actions variable `CODEX_CLOUD_ENVIRONMENT`. The remote task needs the default branch and receives issue or PR data in its prompt, which anyone can write. Treat the environment as untrusted: no secrets and no environment variables, agent internet access off, and no setup script that fetches credentials. Use an access token from a dedicated account.
4. Put the workflows on the default branch, then set the repository Actions variable `REVIEW_AGENT_ENABLED=true`: until it is set, no event starts the worker. Issue triage and explicit tally commands are enabled first. Issue triage answers at most 20 new issues in any 24 hours (`REVIEW_ISSUES_PER_DAY` changes it); a replay is not counted against it. Open a test issue and check for one App-authored comment with suggested labels and `cc @wanikua`. Before you set `REVIEW_PULL_REQUESTS=true`, run the live acceptance check at the end of this page: the Cloud client's output format is only covered by tests against a stand-in. If the Codex GitHub integration already reviews pull requests in this repository, turn one of the two off, or each pull request is reviewed twice. In **Settings → Actions → General**, require approval for workflows from first-time contributors. To replay an existing issue, choose **Actions → Repository review agent → Run workflow**, select the default branch and enter the issue number. Replaying a completed event leaves one reply.

## Operation

| Event | Result |
| --- | --- |
| New issue | A Codex Cloud task suggests labels and summarizes the issue. The App posts the suggestions and mentions the maintainers. |
| PR opened, updated, reopened or marked ready (when `REVIEW_PULL_REQUESTS=true`) | A Cloud task reviews the GitHub file patches for the current head. The App posts findings, review activity and a maintainer mention. It rechecks the head before posting. Drafts are skipped unless `REVIEW_DRAFTS=true`. |
| `/tally`, `@bot tally` or `@<app-slug> tally` | A standalone command from an owner, member or collaborator on a PR timeline or inline review comment posts counts only. It also works on open draft PRs. It does not invoke Codex. |

Counts cover submitted reviews, inline comments including replies, and timeline comments across all pages. Comments from this App and tally commands are excluded from comment counts. The App checks its own identity and event marker to avoid duplicate replies. Maintainers are configured in `scripts/review-bot/maintainers.ts`.

The PR event workflow has no permissions, secrets or checkout. Its run identifies the PR or inline comment. The default-branch worker re-reads the corresponding GitHub resource and verifies the PR head against GitHub's workflow run before submitting any patches. Fork workflows remain subject to GitHub's normal approval rules. If an event could not run, a maintainer can replay the PR by number. Codex returns one JSON file in its task diff. Actions validates it and posts through the installation token. Oversized or unavailable patches reduce the visible coverage count. A failed Cloud task fails the workflow. Replay the issue or PR after correcting the reported error.

Run the event, pagination and Cloud-result tests with `node --test scripts/review-bot/*.test.ts` on Node 24. A live acceptance run needs an installed App, a working Cloud credential, and the workflow on the default branch. In a draft PR, confirm there is no automatic review, post `/tally`, then mark it ready and push a change to check that the review follows the new head.

## Dependency maintenance

Two workflows act as this App so that what they do starts CI: a pull request opened, or a merge made, with the workflow token starts no workflow, and a release needs a CI run on the release commit itself (`release.yml`, `verify`; [Releasing](releasing.md), step 2). Of other commits that reach `main` while a run is going, only the newest gets a run.

- `.github/workflows/apk-pins-refresh.yml` opens one pull request a day when Alpine serves newer revisions of the packages pinned in the runtime images. Its commit is authored and signed off by the App's bot user (`<app-slug>[bot]`), so the DCO check passes. It is never merged automatically.
- `.github/workflows/dependabot-auto-merge.yml` turns on auto-merge (squash) for a Dependabot pull request whose largest update is a patch version, and approves it as the App. Minor and major updates, the review client's updates (`scripts/review-bot/cli`) and the actions' updates (anything under `.github/`) wait for a maintainer.

Setup, once:

1. On the App's **Permissions** page, set Contents and Pull requests to **Read and write**, then accept the new permissions on the installation (organization **Settings → GitHub Apps → Configure**).
2. Under **Settings → Secrets and variables → Dependabot**, add `REVIEW_APP_ID` and `REVIEW_APP_PRIVATE_KEY` with the same values as the Actions secrets. A run started by Dependabot reads Dependabot secrets only.
3. Under **Settings → General**, turn on **Allow auto-merge**.

The `main` ruleset requires one approving review. GitHub counts the App's approval when the App has write access to the repository; if a Dependabot patch pull request still shows the approval as missing, auto-merge stays on and GitHub merges it as soon as a maintainer approves it.
