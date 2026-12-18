# Security policy

How to report a vulnerability privately, and which releases receive security fixes.

## Reporting a vulnerability

Please report vulnerabilities privately. Do not open a public issue, discussion or pull request.

- Use GitHub's private vulnerability reporting ("Report a vulnerability" on the Security tab), or
- email **security@mirabase.io**.

Both channels reach the project lead listed in [MAINTAINERS.md](MAINTAINERS.md#contacts).

Include the affected version or commit, the component (engine, MCP server, SDK, CLI, or the agent plugin and skills), steps to reproduce, and the impact you observed. Remove real API keys and personal data from anything you send.

### A leaked or found API key

- **Your own key** (committed, pasted into a chat or an issue, left in a shared config): revoke it first, then follow [Troubleshooting, "A key leaked"](docs/troubleshooting.md#a-key-leaked). Deleting the commit or the message does not take it back.
- **Someone else's Mirabase key** (`mb_live_…`) that you found in public: email **security@mirabase.io** with the address where it is exposed, not the key itself, and do not use it.

[docs/secret-scanning](docs/secret-scanning/) has gitleaks and TruffleHog rules that find Mirabase keys in a repository or before a commit.

## What to expect

- We usually acknowledge a report within a few working days, then follow up with a first assessment. The project has one maintainer, so these times are best effort, not a guarantee.
- We keep you informed while we fix it and agree on a disclosure date with you; the default is 90 days after the report, or earlier once a fix is released.
- We credit reporters in the release notes unless you ask us not to.

## How a fix is released

1. We confirm the report and open a draft GitHub Security Advisory for it, with the reporter as a collaborator if
   they wish. The fix is developed in the advisory's private fork, not in a public branch or pull request.
2. We request a CVE identifier through the advisory when the issue affects a published version.
3. The fix ships as the next patch release, through the normal release workflow ([docs/releasing.md](docs/releasing.md)).
   Its `CHANGELOG.md` entry has a "Security" section that names the advisory.
4. The advisory is published with the release: affected and fixed versions, severity, and what to do (upgrade, and any
   key to rotate or setting to change).
5. Vulnerable published versions stay downloadable, marked as such: the npm versions are deprecated with a pointer to
   the fixed one, the PyPI versions are yanked, and the GitHub release notes of the affected versions get a warning at
   the top. Image tags of released versions are never moved or deleted (deployments pin them by digest); `X.Y` and
   `latest` move to the fixed release. A version that leaks a secret or cannot be used safely at all is the exception:
   we remove it and say so in the advisory.

## Published images

A release image is published only if a vulnerability scan of both platforms finds no issue of severity **critical** or
**high** that already has a fix in the distribution (see the [temporary arm64
exception](#temporary-exception-for-arm64-expires-2026-12-31) below). Medium and lower findings, and findings without a
fix, do not block a release; we track them and rebuild in the next patch release. Every image is signed and has a
provenance attestation and an SBOM; [docs/self-hosting.md](docs/self-hosting.md#verify-a-release) shows how to verify
them.

### Temporary exception for arm64 (expires 2026-12-31)

Alpine v3.23 has published fixes for busybox, sqlite and cups for x86_64, but its aarch64 package index has not been
updated since 2026-12-15. The linux/arm64 images therefore carry the newest revisions that exist for aarch64, and their
scan accepts these findings, in exactly these packages and revisions, through 2026-12-30: the exception expires at
**2026-12-31 00:00 UTC** (approved by the project lead on 2026-12-19).

| Package (aarch64) | CVEs | Fixed in (x86_64) |
|---|---|---|
| busybox, busybox-binsh, ssl_client 1.37.0-r31 | CVE-2026-124747 (heap overflow in wget's FTP resume), CVE-2026-38754 (heap overflow, denial of service) | 1.37.0-r34, 1.37.0-r32 |
| sqlite-libs 3.53.4-r0 | CVE-2026-119373, CVE-2026-119374, CVE-2026-119379, CVE-2026-119586 | 3.54.1 |
| cups-libs 2.4.18-r0 | CVE-2026-55453 | 2.4.20-r0 |

The images do not run busybox `wget` (health checks and scripts use Node's `fetch` or `curl`), do not open SQLite
databases (sqlite-libs is a dependency of LibreOffice and poppler) and configure no printer (cups-libs is linked by
LibreOffice). The amd64 images have no fixable critical or high findings and are scanned with no exception. The list is
[.github/trivy/arm64-alpine-lag.yaml](.github/trivy/arm64-alpine-lag.yaml), passed to Trivy only for arm64; each entry
expires at 2026-12-31 00:00 UTC, after which the scan fails on these findings again and `pnpm lint` fails until the file
is removed. Once Alpine publishes the aarch64 revisions, the next release moves the arm64 images to them and removes the
exception.

## Supported versions

Mirabase is pre-1.0. Security fixes go into the latest release only: run the latest release and apply migrations as described in [docs/self-hosting.md](docs/self-hosting.md#upgrading). The 0.4.0 packages on npm and PyPI predate this repository and receive no fixes.

## Scope

In scope: this repository's engine, MCP server, SDKs and CLI, and the agent plugin and skills in [mirabase/skills](https://github.com/mirabase/skills), including their default configuration. Report all of them here.

Mirabase Cloud (mirabase.io, console.mirabase.io and api.mirabase.io) is in scope too: report what you find there through the same channels. Use only accounts you own, do not access, change or keep other customers' data, and do not run load or denial-of-service tests.

Out of scope: vulnerabilities in third-party dependencies with no demonstrated impact on Mirabase, denial of service by sending large volumes of traffic to a self-hosted instance, and issues that need an already compromised host or administrator credentials.

## Hardening notes for self-hosting

- Keep every secret in the engine's environment in a secret store, never in a committed file: `MIRABASE_API_KEY`, the database URLs, the object-store credentials and `MIRABASE_OBJECT_STORE_KEY_SECRET`, `MIRABASE_ACCOUNT_MEMORY_KEY_SECRET`, the vector index API key and model keys.
- `MIRABASE_API_KEY_SEAL_KEYS` makes the engine keep an encrypted copy of each new API key so that a person can show it again ([MCP, "Show a key again"](docs/mcp.md#show-a-key-again)). The engine itself leaves it off; `scripts/self-host.sh` and the starter generate one on their first start unless it is set (empty turns it off). Anyone who holds both the database and this key ring can read every live key that has a copy, so keep the ring outside the database host's backups, never reuse the webhook secret key for it, and set it empty if you do not need keys shown again. Issue keys with `"revealable": false` when they should never be shown again. Showing a key needs a console session or an OIDC sign-in, or on a deployment without either the operator's root key; agents' keys never can. It is audited and limited per hour.
- The engine refuses to run as a database superuser or a role that bypasses row-level security; keep it that way.
- Give each agent its own principal and key, limited to the Spaces and capabilities it needs; set a directory limit (`read_root`, `write_root`) on the principal's Space membership.
- Put TLS in front of the engine; it does not terminate TLS itself.
- Stored files, saved pages and conversations can carry instructions aimed at agents, and some of what they say becomes memory: [docs/security-model.md](docs/security-model.md) says what the engine does about it and how to set up keys and Spaces.
- Scan the repositories that hold MCP client configs or deployment files for Mirabase keys ([docs/secret-scanning](docs/secret-scanning/)).
