#!/usr/bin/env bash
# Run before `git tag` (docs/releasing.md, step 2), from the checkout of the commit to tag:
#
#   scripts/publish/preflight.sh vX.Y.Z
#
# A release tag can never move or be re-used, and the release's `verify` job refuses a commit without a successful
# ci.yml run (0.11.2 was lost that way: tagged while CI was still running, and CI then failed). This script checks the
# same things first, so the tag goes out only on a commit that can be released:
#
#   1. `guard.py versions --tag vX.Y.Z`: every package, document and changelog carries the tag's version.
#   2. HEAD is on the repository's main (pushed), or the tip of release/X.Y.Z for a fix release, as `verify` requires
#      (release-commit.sh).
#   3. The latest ci.yml run for HEAD's commit has completed and succeeded. Queued, in progress, failed or cancelled:
#      refused, with the run's address. Re-run a run that failed for a reason outside the commit, then try again.
#   4. A warning only: whether the all-in-one image (ghcr.io/<owner>/mirabase) can be pulled without logging in. The
#      registry answers the same for a package that does not exist yet and for a private one, so the warning says
#      "not publicly pullable"; such a release stops at `image-all-in-one` → "Anonymous pull" until an organization
#      owner makes the package public (One-time setup, step 9).
#
# Needs git, python3 (3.11 or newer), curl and an authenticated `gh` (read access to the repository's Actions). The repository is
# $GH_REPO when set, otherwise the one `gh repo view` finds for this checkout. Changes nothing.
set -euo pipefail
cd "$(dirname "$0")/../.."

TAG=${1:-}
printf '%s' "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$' || { echo "usage: scripts/publish/preflight.sh vX.Y.Z[-rc.N]" >&2; exit 2; }
for tool in git python3 curl gh; do
  command -v "$tool" >/dev/null || { echo "preflight: $tool is not installed" >&2; exit 2; }
done

python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' \
  || { echo "preflight: python3 is $(python3 -V 2>&1 | cut -d' ' -f2); guard.py needs 3.11 or newer (tomllib)" >&2; exit 2; }

REPOSITORY=${GH_REPO:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}
SHA=$(git rev-parse HEAD)
failed=0
refuse() { echo "  REFUSED: $*" >&2; failed=1; }

echo "Preflight for $TAG at $SHA ($REPOSITORY)"

echo "1. Versions"
if ! python3 -I scripts/publish/guard.py versions --tag "$TAG" >/dev/null; then
  refuse "guard.py versions --tag $TAG failed (above): set the version everywhere first (step 1)"
fi

echo "2. On main, or the tip of the release branch"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "  note: the working tree has uncommitted changes; the tag takes HEAD as committed"
fi
if where=$(scripts/publish/release-commit.sh "$TAG" "$SHA" "$REPOSITORY" 2>&1); then
  echo "  $where"
else
  refuse "$where; push it first, or tag the tip of its branch"
fi

echo "3. CI"
# The newest run first, without the runs of pull requests: they tested the merge with the base branch, not this commit.
# A re-run keeps its run id and shows the state of its latest attempt.
if run=$(gh api "repos/$REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$SHA&per_page=100" \
  --jq '[.workflow_runs[] | select(.event != "pull_request")][0] | select(.) | "\(.status) \(.conclusion // "-") \(.html_url)"'); then
  read -r run_status run_conclusion run_url <<<"${run:-none - -}"
else
  run_status=unreadable run_conclusion=- run_url=-
fi
case "$run_status/$run_conclusion" in
  unreadable/*) refuse "could not read the ci.yml runs of $REPOSITORY (is gh logged in?)" ;;
  completed/success) echo "  ci.yml passed: $run_url" ;;
  none/*) refuse "ci.yml has no run for $SHA yet; push the commit to main and wait for it, or start CI on the release branch by hand" ;;
  completed/*) refuse "ci.yml finished with '$run_conclusion': $run_url (fix it, or re-run it if the cause is outside the commit)" ;;
  *) refuse "ci.yml is still '$run_status': $run_url (wait until it has passed)" ;;
esac

echo "4. All-in-one image"
owner=${REPOSITORY%%/*}
owner=$(printf '%s' "$owner" | tr '[:upper:]' '[:lower:]')
if curl -fsS -o /dev/null "https://ghcr.io/token?service=ghcr.io&scope=repository:$owner/mirabase:pull" 2>/dev/null; then
  echo "  ghcr.io/$owner/mirabase can be pulled without logging in"
else
  echo "  WARNING: ghcr.io/$owner/mirabase is not publicly pullable (not created yet, or private). This release will"
  echo "  stop at image-all-in-one -> \"Anonymous pull\" until an organization owner makes the package public"
  echo "  (docs/releasing.md, One-time setup, step 9); the engine, chart and packages are released all the same."
fi

if [ "$failed" = 1 ]; then
  echo "Do not tag $TAG yet." >&2
  exit 1
fi
echo "Ready: git tag -s $TAG -m \"Mirabase ${TAG#v}\" && git push origin $TAG"
