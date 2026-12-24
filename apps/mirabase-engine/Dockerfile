# Runtime image of the Mirabase engine. No `# syntax=` line: nothing here needs a newer frontend than the builder's own,
# and that line made every build, even a fully cached one, fetch the frontend image from Docker Hub first.
# The build context is the repository root, where the pnpm workspace lockfile
# lives, not this directory:
#
#   docker buildx build --platform linux/arm64 --load \
#     -f apps/mirabase-engine/Dockerfile -t mirabase-engine:plan-test .
#
# One image serves every role. The API (`MIRABASE_ROLE=ingest,retriever`) and the worker (`MIRABASE_ROLE=worker`) differ
# by one environment variable and their minimal configuration; src/bootstrap/runtime-role.ts resolves the routes and
# background load at startup. With separate images, version skew between API and worker raises no error (ingestion just
# stalls at a stage, or retrieval misses fresh writes); with one image, skew shows as two different digests in the
# deployment manifest.

# The build stage and the runtime stage use different bases on purpose. The build stage stays on bookworm-slim, where
# the locked toolchain (corepack, pnpm, tsc) is validated on glibc. The runtime stage only runs `node dist/*.js` and
# uses alpine: Debian's base carries CRITICAL/HIGH findings marked will_not_fix upstream in packages the runtime never
# uses, and alpine has none. Build-stage packages never reach the final layer.
#
# Both bases are pinned by digest, not by tag: a tag is mutable, and a rebuild of the same commit could silently get a
# different runtime. The tag is written for readers; docker resolves `@sha256:`. The digest is the multi-platform index
# digest, so amd64 and arm64 share one FROM line.
#
# Do not turn the base into `ARG NODE_BASE=…`: `--build-arg` could then replace the pinned base from the command line.
#
# To change a base, edit its FROM line. scripts/quality/dockerfile-pins.mjs (CI lint) fails when a FROM has no digest,
# and when a package of the runtime stage (the last FROM) has no exact revision.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build

# corepack takes pnpm from `packageManager` in the root package.json, the same version local runs and CI use. Do not
# repeat the version here: two copies drift.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /repo

# Copy the manifests and install before copying sources, so that a source change does not rerun dependency resolution.
# Every workspace package.json is required: `--frozen-lockfile` checks the importer set against the lockfile and fails
# when one is missing.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/mirabase-engine/package.json apps/mirabase-engine/
COPY sdk/package.json sdk/
COPY packages/document-parsing/package.json packages/document-parsing/
COPY packages/database/package.json packages/database/
COPY packages/retrieval-policy/package.json packages/retrieval-policy/
COPY packages/evidence/package.json packages/evidence/
COPY packages/plugin-api/package.json packages/plugin-api/
COPY packages/text-boundaries/package.json packages/text-boundaries/
COPY packages/chunking/package.json packages/chunking/
COPY packages/lexical/package.json packages/lexical/


# `--ignore-scripts`: no transitive dependency gets to run code during install. Nothing in the tree compiles native code
# at install time; the one prebuilt native dependency, `@firecrawl/anydoc` (napi-rs, Office parsing), ships a `.node`
# binary per platform and has no install script.
#
# libc: this stage is glibc (bookworm) and the runtime stage is musl (alpine), and pnpm picks optional platform packages
# for the machine that runs the install. `pnpm.supportedArchitectures` in the root package.json declares both glibc and
# musl so that the musl variants are installed too; `--prod deploy` below carries every declared variant into /prod, and
# on alpine the loader selects the musl one.
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY packages/document-parsing/tsconfig.json packages/document-parsing/README.md packages/document-parsing/
COPY packages/database/tsconfig.json packages/database/README.md packages/database/
COPY packages/text-boundaries/tsconfig.json packages/text-boundaries/README.md packages/text-boundaries/
COPY packages/document-parsing/src packages/document-parsing/src
COPY packages/database/src packages/database/src
COPY packages/retrieval-policy/tsconfig.json packages/retrieval-policy/README.md packages/retrieval-policy/
COPY packages/retrieval-policy/src packages/retrieval-policy/src
COPY packages/evidence/tsconfig.json packages/evidence/README.md packages/evidence/
COPY packages/evidence/src packages/evidence/src
COPY packages/plugin-api/tsconfig.json packages/plugin-api/README.md packages/plugin-api/
COPY packages/plugin-api/src packages/plugin-api/src
COPY packages/text-boundaries/src packages/text-boundaries/src
COPY packages/chunking/tsconfig.json packages/chunking/README.md packages/chunking/
COPY packages/chunking/src packages/chunking/src
COPY packages/lexical/tsconfig.json packages/lexical/README.md packages/lexical/
COPY packages/lexical/src packages/lexical/src
COPY apps/mirabase-engine/tsconfig.json apps/mirabase-engine/
COPY apps/mirabase-engine/src apps/mirabase-engine/src
COPY scripts/architecture/check-module-boundaries.mjs scripts/architecture/modules.json \
     scripts/architecture/engine-upward-edges.json scripts/architecture/
RUN node scripts/architecture/check-module-boundaries.mjs && pnpm -C apps/mirabase-engine build

# The digest of the engine sources this image is built from. The starter compares it with the checkout next to
# compose.quickstart.yml and says when the image was built from other sources (src/starter/starter-build.ts). The code
# just built computes it, so the rule is the one the starter applies.
RUN node apps/mirabase-engine/dist/starter/source-digest-cli.js apps/mirabase-engine/src > /repo/engine-source.sha256

# The production tsconfig already excludes testing, *-test-support, test-fixture and vitest.config, so tsc does not emit
# them. They are deleted by name here as well; because such a list goes stale, the guard below checks content rather
# than names.
RUN set -eu; \
    cd /repo/apps/mirabase-engine/dist; \
    rm -rf testing; \
    rm -f cloud-api/test-fixture.js \
          cloud-api/mcp/vitest.config.js \
          cloud-api/resources/answer-test-support.js \
          cloud-api/resources/entry-delete-test-support.js \
          cloud-api/resources/source-route-test-support.js \
          authority/tier-review-test-support.js

# `.d.ts` files and source maps are build artefacts that the runtime never reads, and `.js.map` records the
# `../src/**.ts` layout. The final layer keeps only `.js`.
RUN find /repo/apps/mirabase-engine/dist -type f ! -name '*.js' -delete

# Guard by content, not by name: any file left in dist that imports vitest or contains the test database connection
# string is test-only, and the build fails rather than shipping it. The second check (only `.js` remains) catches a
# broken `find` above.
RUN set -eu; \
    cd /repo/apps/mirabase-engine/dist; \
    if grep -rlE '["'"'"']vitest["'"'"']|mirabase:mirabase@' .; then \
      echo "The files above are test-only and must not be in the runtime image; add them to the delete list in the Dockerfile" >&2; \
      exit 1; \
    fi; \
    if find . -type f ! -name '*.js' | grep .; then \
      echo "dist contains files other than .js; the final layer keeps only what the runtime reads" >&2; \
      exit 1; \
    fi

# Resolve production dependencies separately. The install above is the full set (typescript, vitest, …); `deploy`
# produces a self-contained node_modules with only the engine's `dependencies`.
#
# `--legacy`: pnpm 10 deploys only workspaces with `inject-workspace-packages=true` by default; the legacy deploy copies
# the built internal workspace packages into the production closure.
RUN pnpm --filter @mirabase/engine --prod --legacy --ignore-scripts deploy /prod

# `node_modules/.modules.yaml` is pnpm's own bookkeeping; node never reads it. It is also the only non-reproducible file
# in the image: it records `prunedAt` (the build's wall clock) and `storeDir` (an absolute path on the build machine).
# Removing it makes a rebuild of the same commit produce the same digest.
RUN rm -f /prod/node_modules/.modules.yaml

# pnpm includes workspace READMEs even when a package's files allowlist only
# names dist. They are repository documentation, not runtime artifacts. Keep
# the build-stage READMEs for the module gate and all third-party licenses.
RUN set -eu; \
    for package in /prod/node_modules/@mirabase/*; do \
      test -d "$package"; \
      rm -f "$package/README.md"; \
    done

# The runtime base is alpine, not the build stage's bookworm. Its system packages have no known findings, while the
# bookworm-slim and distroless bases carry unfixable ones; distroless also has no shell, which the package install
# and the guards below need.
#
# The Node version equals the build stage's (24.24.0): the node that runs dist is the node that compiled it, with a
# different libc.
#
# Only the node binary and its entry point are taken from the Node image, onto a plain Alpine image. The rest of the
# Node image is npm, corepack, yarn, the C headers and, in 24.24.0-alpine3.24, a cached copy of Alpine's package index.
# The engine uses none of it, a later `rm` would leave its bytes in the image, and the release scan
# (scripts/publish/release-scan.sh) reads every layer and takes checksums in that index for tokens.
#
# The base stays on Alpine 3.23 although the Node project publishes 24.24.0 for 3.24 only. On 3.24 the packages below
# bring in libdvdcss (GPL, decrypts DVDs), which this image does not redistribute; on 3.23 they do not, and a check after
# the install keeps it so. The binary links to musl, libstdc++ and libgcc only, and 3.23 has every symbol it needs: musl
# resolves them all when node starts, so the `node -p` below fails the build if a later binary needs a newer Alpine.
FROM node:24.24.0-alpine3.24@sha256:0a86784c21bbebb1d901d01fcfb06659da580c0d7e81a712d93e4fa2fb3a89f0 AS node

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2

LABEL org.opencontainers.image.title="mirabase-engine" \
      org.opencontainers.image.description="Mirabase engine, the open-source agentic Dropbox: a file system, a knowledge base and long-term memory for AI agents over REST and MCP. API and worker in one image." \
      org.opencontainers.image.url="https://mirabase.io" \
      org.opencontainers.image.documentation="https://github.com/mirabase/mirabase/blob/main/docs/self-hosting.md" \
      org.opencontainers.image.vendor="Mirabase" \
      org.opencontainers.image.base.name="docker.io/library/alpine:3.23" \
      org.opencontainers.image.base.digest="sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2"

# ffmpeg is the pinned media preprocessor used before ASR and for video audio extraction.
# poppler-utils renders scanned PDF pages before the approved OCR provider is called.
# LibreOffice converts legacy Office / RTF / OpenDocument / iWork to the existing OOXML path.
# Install only the common engine and Writer/Calc/Impress filters, not the libreoffice meta
# package, Base, Draw, desktop integrations, help or extra locales. Alpine does not split a
# headless-only common engine: its required Qt/GTK shared libraries remain dependencies;
# no display server or GUI session is installed or started. The converter uses --headless.
# The CJK font subset includes normal/bold; omit font-noto-cjk-extra (all other weights).
# These exact revisions exist for both aarch64 and x86_64 in Alpine v3.23 (main and community).
# The immutable Alpine base has older packages than v3.23 serves today, so these are upgraded here (CVEs from Alpine's
# secfixes):
# - openssl (libcrypto3, libssl3) 3.5.10-r0; the base has 3.5.9-r0, without the fixes of 3.5.9-r1 (CVE-2026-88822,
#   CVE-2026-88823, CVE-2026-95691, CVE-2026-95692, CVE-2026-107496) and 3.5.10-r0 (CVE-2026-84785, CVE-2026-84786,
#   CVE-2026-107493, CVE-2026-107494, CVE-2026-120666, CVE-2026-121482, CVE-2026-124709).
# - zlib 1.4-r0 (CVE-2026-4738); the base has 1.3.2-r1.
# - busybox (with busybox-binsh and ssl_client, built from it) 1.37.0-r34 (CVE-2026-140044, CVE-2026-38754,
#   CVE-2026-38753, CVE-2025-60876, CVE-2026-124747, CVE-2026-38755); the base has r30. It is pinned per architecture,
#   because Alpine's builders do not publish a revision for every architecture on the same day and v3.23 keeps only the
#   newest one. An unknown architecture fails the build instead of installing an unpinned busybox.
# libstdc++ and libgcc are what the node binary links to (with musl).
# pcre2 10.49-r0 fixes CVE-2026-103111; it is only a transitive dependency of the packages below, so it is pinned
# explicitly to keep the fix in place. musl (with musl-utils) 1.2.5-r24 fixes CVE-2026-107891; the base has it already,
# and the pin keeps it.
# Require exact v3.23 revisions so a mirror change fails the build instead of silently producing a different OS-package
# state. Alpine drops superseded revisions from v3.23 when it ships a security update, and a cold build then fails with
# "unable to select packages": scripts/quality/apk-pins-refresh.mjs moves the pins, and this comment is updated by hand.
# Node itself is statically linked to OpenSSL 3.5.10 (`process.versions.openssl`); `ldd /usr/local/bin/node` has no
# libssl/libcrypto edge, so the APK openssl packages do not replace Node's TLS implementation.
# apk.log records the wall clock of the install. It is not runtime state, and retaining it makes two
# otherwise byte-identical release builds produce different layer digests.
# apk-tools 3 can leave the package index in /var/cache/apk in spite of --no-cache; it goes for the same reasons, and the
# release scan takes checksums in it for tokens.
# scripts/quality/dockerfile-pins.mjs fails when one of these packages has no exact revision.
RUN case "$(apk --print-arch)" in \
      x86_64) apk add --no-cache busybox=1.37.0-r34 busybox-binsh=1.37.0-r34 ssl_client=1.37.0-r34 ;; \
      aarch64) apk add --no-cache busybox=1.37.0-r34 busybox-binsh=1.37.0-r34 ssl_client=1.37.0-r34 ;; \
      *) echo "no busybox pin for $(apk --print-arch)" >&2; exit 1 ;; \
    esac \
    && apk add --no-cache \
      libstdc++=15.2.0-r2 \
      libgcc=15.2.0-r2 \
      ffmpeg=8.0.1-r1 \
      libcrypto3=3.5.10-r0 \
      libssl3=3.5.10-r0 \
      pcre2=10.49-r0 \
      zlib=1.4-r0 \
      musl=1.2.5-r24 \
      musl-utils=1.2.5-r24 \
      poppler-utils=25.12.0-r0 \
      libreoffice-common=25.8.1.1-r5 \
      libreoffice-writer=25.8.1.1-r5 \
      libreoffice-calc=25.8.1.1-r5 \
      libreoffice-impress=25.8.1.1-r5 \
      font-noto-cjk=0_git20220127-r1 \
    && rm -rf /var/log/apk.log /var/cache/apk/*

# libdvdcss must not come in with a package update or a change of the Alpine release (see the base above). This reads
# apk's database, because `apk info` would download the package index into this layer.
RUN set -eu; \
    grep -qx P:ffmpeg /lib/apk/db/installed || { echo "cannot read the list of installed packages" >&2; exit 1; }; \
    if grep -qx P:libdvdcss /lib/apk/db/installed; then \
      echo "libdvdcss is installed; this image must not redistribute it" >&2; exit 1; \
    fi

# `NODE_ENV=production` is also the engine's production mode marker: when Qdrant is selected, the key and both
# collection names must be configured explicitly (`search-projection/qdrant/config.ts`). Otherwise it only affects
# third-party libraries.
ENV NODE_ENV=production

# Listen on 0.0.0.0, not the code's 127.0.0.1 default, which is for a development process run directly on a host. In a
# container that default fails silently: the process starts, the logs look normal, and every health check from outside
# times out. The container's network boundary comes from the orchestrator (security groups, the compose network), not
# from the bind address.
ENV MIRABASE_HOST=0.0.0.0 \
    MIRABASE_PORT=4010

# The raw L0 layer lives at an explicitly declared path. Undeclared, `resolveStorageLayout` falls back to a relative
# development default (`/data/mirabase` here) that does not exist and is not writable by a non-root user, and the
# failure appears only when content is first written, after the 202 receipt has been sent. Mount a volume at this path;
# it stays nearly empty when capture originals go to the object store (`MIRABASE_CAPTURE_ORIGIN_STORE=object`).
ENV MIRABASE_STORAGE_ROOT=/var/lib/mirabase

WORKDIR /app

# The image has node and no package manager: npm, npx, yarn and corepack are third-party JavaScript that is never
# executed, shows up in vulnerability reports, and would let anyone who can run a command in the container download and
# execute code with `npm i`. The entry point is the Node image's: it runs a command as given, and `node` when the first
# argument is an option or a file.
COPY --from=node /usr/local/bin/node /usr/local/bin/docker-entrypoint.sh /usr/local/bin/
# Node's license and those of the libraries built into it (NOTICE names this file). It comes from the build stage, which
# has the same Node version, because the Alpine image has it on amd64 only.
COPY --from=build /usr/local/LICENSE /usr/local/LICENSE
RUN set -eu; \
    node -p '"node " + process.version + " " + process.arch + ", OpenSSL " + process.versions.openssl'; \
    if command -v npm || command -v npx || command -v yarn || command -v corepack; then \
      echo "a package manager is in the image; the final layer must contain only node" >&2; exit 1; \
    fi
ENTRYPOINT ["docker-entrypoint.sh"]

# Run as non-root, as `node` (uid and gid 1000, the ids the Node image gives it, so existing volumes keep their owner).
# The storage root must be created and chowned before switching user. adduser writes the day of the build to /etc/shadow;
# it is cleared so that the file does not depend on the date.
RUN addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node \
    && sed -i 's/^node:!:[0-9]*:/node:!::/' /etc/shadow \
    && install -d -o node -g node -m 0750 /var/lib/mirabase

# package.json must be in the final layer: it holds `"type": "module"`, without which node reads every `.js` in dist as
# CommonJS and fails on the first import.
COPY --from=build --chown=node:node /repo/apps/mirabase-engine/package.json ./package.json
COPY --from=build --chown=node:node /prod/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/mirabase-engine/dist ./dist

# The public API document ships with the image: `GET /v2/openapi.yaml` serves it. Only that one, so the image holds no
# document of console or operator operations. It comes from the same build as the code.
COPY --chown=node:node schema/tsp-output/developer/openapi.public.yaml ./contract/developer/openapi.public.yaml
COPY --from=build --chown=node:node /repo/engine-source.sha256 ./engine-source.sha256

# The commit this image is built from, when the build is given one (`--build-arg MIRABASE_SOURCE_REVISION=<sha>`; the
# release workflow and the Compose files pass it through). The starter prints it. Declared last, so that a new commit
# rebuilds no layer above, and empty by default, so that a build without it stays reproducible.
ARG MIRABASE_SOURCE_REVISION=""
ENV MIRABASE_SOURCE_REVISION=${MIRABASE_SOURCE_REVISION}

# The license of this repository and the notice listing the third-party software the image contains.
COPY --chown=node:node LICENSE NOTICE ./

USER node
EXPOSE 4010

# Migrations do not run at startup: `openDb` only checks that the ledger is current and refuses to start with
# MigrationsPendingError when it is behind. Migrating is a separate deployment step, the same image with another entry
# point:
#
#   docker run --rm -e MIRABASE_MIGRATION_DATABASE_URL=… <image> node dist/migrate.js
#
# Chaining a migration before CMD would make N replicas race at startup (the advisory lock in deploy.ts handles
# concurrency but not old and new code each migrating during a rolling update), and a failed migration would become a
# restart loop instead of a visible, fail-fast deployment step.
CMD ["node", "dist/developer-server.js"]
