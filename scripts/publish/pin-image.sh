#!/usr/bin/env bash
# Points the two Compose files at the published engine image of a release. Two uses (docs/releasing.md):
#
#   scripts/publish/pin-image.sh --tag-only 0.12.0
#       Step 1 of every release after the first, before the tag: the release's own image by tag. The image does not
#       exist yet, so nothing is checked; until it is published, Compose builds it from the checkout (the image line
#       keeps its `build:`: `up` ignores the failed pull of a service that can be built, and `up --build` does not
#       pull it; .github/workflows/ci.yml, job deploy-templates, checks both on every commit), and once it is, a
#       checkout of the tag pulls it. scripts/publish/guard.py refuses a tag whose Compose files name another version.
#
#   scripts/publish/pin-image.sh 0.11.0 sha256:<digest from the release notes>
#       Step 4, on main, after the release workflow has published the image: the same image, pinned by digest. Never
#       before: until the digest exists, `main` must keep building the image, or a fresh clone cannot start. Before it
#       changes anything it asks the registry, without credentials, for the digest and checks that the version tag
#       points at it; --no-verify skips that check (for a dry run without network).
#
# Both replace the default of MIRABASE_IMAGE and remove `pull_policy: never`, so `docker compose up` pulls the image.
# The second also moves the default engine of the all-in-one image (ARG ENGINE_IMAGE in deploy/all-in-one/Dockerfile),
# which must stay pinned by digest; the release itself always builds that image on its own engine digest.
# The second also moves the Docker Hub lines (`docker.io/mirabase/mirabase-engine:X.Y.Z` in the README files and
# docs/troubleshooting.md), but only when Docker Hub, asked without credentials, serves the version at the same digest:
# the Docker Hub copy is optional and can be missing or late (docs/releasing.md, "Docker Hub"). Otherwise those lines
# keep the version they name, which Docker Hub has, and the script says so; it never fails on Docker Hub.
# The second also moves the clone lines of the documentation (`git clone --branch vX.Y.Z` in the README files and
# docs/) to a final version: they name the newest release whose image is published. A clone of main pulls that image
# too, except between a release commit and this step, when main names an image that does not exist yet and Compose
# builds it from the source (6 to 15 minutes).
# To run an image built from the checkout instead, set MIRABASE_IMAGE=mirabase-engine:local and use `up -d --build`.
set -euo pipefail
cd "$(dirname "$0")/../.."

VERIFY=1
TAG_ONLY=0
case "${1:-}" in
  --no-verify) VERIFY=0; shift ;;
  --tag-only) TAG_ONLY=1; VERIFY=0; shift ;;
esac
VERSION=${1:-}
DIGEST=${2:-}
REPOSITORY=${MIRABASE_IMAGE_REPOSITORY:-ghcr.io/mirabase/mirabase-engine}
FILES=(compose.quickstart.yml docker-compose.yml)
HUB_REPOSITORY=${MIRABASE_HUB_REPOSITORY:-docker.io/mirabase/mirabase-engine}
HUB_FILES=(README.md docs/i18n/README.*.md docs/troubleshooting.md)

usage() {
  echo "usage: scripts/publish/pin-image.sh --tag-only <X.Y.Z>" >&2
  echo "       scripts/publish/pin-image.sh [--no-verify] <X.Y.Z> <sha256:digest>" >&2
  exit 2
}
printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$' || usage
if [ "$TAG_ONLY" = 1 ]; then
  [ -z "$DIGEST" ] || usage
else
  printf '%s' "$DIGEST" | grep -Eq '^sha256:[0-9a-f]{64}$' || usage
fi

if [ "$VERIFY" = 1 ]; then
  # Asked without credentials, with a token anyone can get: this is what a fresh clone can pull.
  case "$REPOSITORY" in ghcr.io/*) ;; *) echo "only ghcr.io images can be checked; use --no-verify for $REPOSITORY" >&2; exit 2 ;; esac
  name=${REPOSITORY#ghcr.io/}
  token=$(curl -fsS "https://ghcr.io/token?service=ghcr.io&scope=repository:$name:pull" | sed -n 's/.*"token": *"\([^"]*\)".*/\1/p') || true
  digest_of() { # <tag or digest>: the digest the registry serves for it
    curl -fsSI "https://ghcr.io/v2/$name/manifests/$1" -H "Authorization: Bearer $token" \
      -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" \
      | tr -d '\r' | sed -n 's/^[Dd]ocker-[Cc]ontent-[Dd]igest: *//p'
  }
  have=$(digest_of "$DIGEST") || true
  if [ "$have" != "$DIGEST" ]; then
    echo "$REPOSITORY@$DIGEST cannot be pulled anonymously; is the image published and the package public?" >&2
    exit 1
  fi
  have=$(digest_of "$VERSION") || true
  if [ "$have" != "$DIGEST" ]; then
    echo "$REPOSITORY:$VERSION points at ${have:-nothing}, not at $DIGEST" >&2
    exit 1
  fi
fi

# Docker Hub, asked the same way: HUB is 1 only when it serves this version at this digest. Never a reason to stop.
HUB=0
HUB_NOTE=
if [ "$TAG_ONLY" = 1 ]; then
  :
elif [ "$VERIFY" = 0 ]; then
  HUB_NOTE="not checked (--no-verify)"
elif [ "${VERSION#*-}" != "$VERSION" ]; then
  HUB_NOTE="$VERSION is a release candidate, and they name final releases only"
elif [ "${HUB_REPOSITORY#docker.io/}" = "$HUB_REPOSITORY" ]; then
  HUB_NOTE="only docker.io images can be checked, not $HUB_REPOSITORY"
else
  hub_name=${HUB_REPOSITORY#docker.io/}
  hub_token=$(curl -fsS "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$hub_name:pull" | sed -n 's/.*"token": *"\([^"]*\)".*/\1/p') || true
  hub_have=$(curl -fsI "https://registry-1.docker.io/v2/$hub_name/manifests/$VERSION" -H "Authorization: Bearer $hub_token" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" \
    | tr -d '\r' | sed -n 's/^[Dd]ocker-[Cc]ontent-[Dd]igest: *//p') || true
  if [ "$hub_have" = "$DIGEST" ]; then
    HUB=1
  else
    HUB_NOTE="Docker Hub serves $HUB_REPOSITORY:$VERSION at ${hub_have:-nothing}, not at $DIGEST"
  fi
fi

# Every file is checked before any is changed, so that a refusal leaves the tree as it was.
ALL_IN_ONE=deploy/all-in-one/Dockerfile
for file in "${FILES[@]}"; do
  grep -q '^  image: \${MIRABASE_IMAGE:-[^}]*}$' "$file" || { echo "$file: no engine image line of the form 'image: \${MIRABASE_IMAGE:-…}'" >&2; exit 1; }
done
if [ "$TAG_ONLY" = 0 ]; then
  grep -q '^ARG ENGINE_IMAGE=[^ ]*@sha256:[0-9a-f]\{64\}$' "$ALL_IN_ONE" || { echo "$ALL_IN_ONE: no line of the form 'ARG ENGINE_IMAGE=…@sha256:…'" >&2; exit 1; }
fi

IMAGE="$REPOSITORY:$VERSION${DIGEST:+@$DIGEST}"
for file in "${FILES[@]}"; do
  next=$(mktemp)
  sed -e "s|^  image: \${MIRABASE_IMAGE:-[^}]*}\$|  image: \${MIRABASE_IMAGE:-$IMAGE}|" -e '/^  pull_policy: never$/d' "$file" >"$next"
  cat "$next" >"$file"
  rm -f "$next"
  echo "$file: engine image is $IMAGE"
done

# A tag-only line changes no sentence: the documentation describes the published image from the first release on.
[ "$TAG_ONLY" = 0 ] || exit 0

next=$(mktemp)
sed -e "s|^ARG ENGINE_IMAGE=.*\$|ARG ENGINE_IMAGE=$IMAGE|" "$ALL_IN_ONE" >"$next"
cat "$next" >"$ALL_IN_ONE"
rm -f "$next"
echo "$ALL_IN_ONE: default engine image is $IMAGE"

hub_re=$(printf '%s' "$HUB_REPOSITORY" | sed 's/[.]/\\./g')
if [ "$HUB" = 1 ]; then
  for file in "${HUB_FILES[@]}"; do
    grep -Eq "$hub_re:[0-9]+\.[0-9]+\.[0-9]+" "$file" || continue
    next=$(mktemp)
    sed -E "s|($hub_re):[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?|\1:$VERSION|g" "$file" >"$next"
    cat "$next" >"$file"
    rm -f "$next"
    echo "$file: Docker Hub image is $HUB_REPOSITORY:$VERSION"
  done
else
  echo
  echo "Docker Hub lines left as they are: $HUB_NOTE."
  echo "Once Docker Hub serves $VERSION at this digest (docs/releasing.md, \"Docker Hub\"), run this script again to"
  echo "move them. Lines:"
  grep -n -E "$hub_re:[0-9]+\.[0-9]+\.[0-9]+" "${HUB_FILES[@]}" 2>/dev/null || true
fi

# The clone lines, for a final version only: a release candidate's image is not what a new user should start.
if [ "${VERSION#*-}" = "$VERSION" ]; then
  for file in README.md docs/*.md docs/*/*.md; do
    grep -Eq 'git clone --branch v[0-9]+\.[0-9]+\.[0-9]+' "$file" || continue
    next=$(mktemp)
    sed -E "s/(git clone --branch )v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?/\1v$VERSION/g" "$file" >"$next"
    cat "$next" >"$file"
    rm -f "$next"
    echo "$file: clone lines name v$VERSION"
  done
fi

echo
echo "Still to edit by hand, in the same commit (first release only): the comment above each image line, and every"
echo "sentence that says the image is built locally, that nothing is published yet, or what changes at $VERSION. In"
echo "the README files that is the same sentences in all seven languages. Lines that may need it:"
version_re=$(printf '%s' "${VERSION%%-*}" | sed 's/\./\\./g')
# English, then the phrases the translated README files use for "the first release", "no image is published yet" and
# "release candidate". `@next` installs the last candidate after the final release (that goes to `latest`).
grep -n -i -E "builds? (the|it) (engine )?image|until the first release|first start builds|mirabase-engine:local|pull_policy|$version_re|first release|pre-release|not published|@next|release candidate|primera versión|todavía no hay una imagen|versión candidata|最初のリリース|まだ公開されていない|リリース候補|첫 릴리스|아직 배포된|릴리스 후보|ersten Release|noch kein Engine-Image|première version publiée|aucune image|version candidate|首个正式版本|尚未发布|候选版本" \
  "${FILES[@]}" README.md docs/i18n/README.*.md AGENTS.md CONTRIBUTING.md SECURITY.md docs/*.md scripts/install.sh scripts/self-host.sh \
  sdk/README.md sdk-python/README.md sdk-go/README.md integrations/README.md integrations/*/README.md \
  integrations/js/*/README.md integrations/python/*/README.md clients/mirabase-cli/README.md \
  clients/mirabase-cli/packaging/npm/root/README.md \
  2>/dev/null || true
