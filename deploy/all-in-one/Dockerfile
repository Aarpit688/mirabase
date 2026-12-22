# Mirabase in one container: PostgreSQL, the bundled embedding model and the engine, for trying Mirabase out with a
# single `docker run`, and for MCP directories that start the server as a local process (`mcp-stdio`). Not for
# production: there the database and the model run as their own services (compose.quickstart.yml, deploy/helm).
#
#   docker build -f deploy/all-in-one/Dockerfile -t mirabase-all-in-one .
#   docker run -p 127.0.0.1:4010:4010 -v mirabase:/var/lib/mirabase mirabase-all-in-one
#   docker run -i --rm -e MIRABASE_EMBEDDING=hash mirabase-all-in-one mcp-stdio
#
# The build context is the repository root. Everything the container keeps is under /var/lib/mirabase.
#
# ENGINE_IMAGE is the engine image this one adds to. A release builds it on the engine image of the same release, by
# the digest release-image.yml signed (release-image-all-in-one.yml passes it); the default is the last published
# engine, by digest, so a build works without arguments. scripts/publish/pin-image.sh moves the default together with
# the Compose files. To use an engine built from the checkout:
#
#   docker build -f apps/mirabase-engine/Dockerfile -t mirabase-engine:local .
#   docker build -f deploy/all-in-one/Dockerfile --build-arg ENGINE_IMAGE=mirabase-engine:local -t mirabase-all-in-one .
ARG ENGINE_IMAGE=ghcr.io/mirabase/mirabase-engine:0.11.8@sha256:affe2f5951164ff83bd38cbb562cda0aac000e1be06af7fe8f25422590aa3bb1
FROM ${ENGINE_IMAGE}

LABEL org.opencontainers.image.title="mirabase" \
      org.opencontainers.image.description="Mirabase in one container: PostgreSQL, the embedding model and the engine, for trying Mirabase out. Not for production." \
      org.opencontainers.image.url="https://mirabase.io" \
      org.opencontainers.image.source="https://github.com/mirabase/mirabase" \
      org.opencontainers.image.licenses="Apache-2.0 AND MIT AND GPL-2.0-or-later AND LGPL-2.1-or-later AND MPL-2.0 AND OFL-1.1 AND PostgreSQL AND curl"

USER root
# The pins below are revisions of one Alpine release, the one the engine's Dockerfile in this checkout is based on
# (scripts/quality/apk-pins-refresh.test.mjs compares the two). An engine image on another release cannot install them.
RUN case "$(cat /etc/alpine-release)" in \
      3.23.*) ;; \
      *) echo "these pins are for an engine image on Alpine 3.23, and this one is on $(cat /etc/alpine-release): build apps/mirabase-engine/Dockerfile from this checkout and name that image in the ENGINE_IMAGE argument (see the top of this file)" >&2; exit 1 ;; \
    esac
# Packages the engine image already has, held at these revisions so that an engine image built before an Alpine security
# update gets it here:
# - sqlite-libs 3.54.1-r1 (CVE-2026-119371 to -119379, -119591, -119586), a dependency of python3, gpg and nss.
# - busybox 1.37.0-r34 (with busybox-binsh and ssl_client; CVE-2026-140044, -38753, -38754, -38755, -124747 and
#   CVE-2025-60876).
# - cups-libs 2.4.21-r0 (CVE-2026-107655, -107885, -118978), a LibreOffice dependency.
# They are pinned per architecture because Alpine's builders do not publish a revision for every architecture on the
# same day; both architectures now have these revisions. An unknown architecture fails the build.
# apk-tools 3 can leave the package index in /var/cache/apk in spite of --no-cache; it is removed in the same layer.
RUN case "$(apk --print-arch)" in \
      x86_64) apk add --no-cache sqlite-libs=3.54.1-r1 busybox=1.37.0-r34 busybox-binsh=1.37.0-r34 \
        ssl_client=1.37.0-r34 cups-libs=2.4.21-r0 ;; \
      aarch64) apk add --no-cache sqlite-libs=3.54.1-r1 busybox=1.37.0-r34 busybox-binsh=1.37.0-r34 \
        ssl_client=1.37.0-r34 cups-libs=2.4.21-r0 ;; \
      *) echo "no pins for $(apk --print-arch)" >&2; exit 1 ;; \
    esac \
    && apk add --no-cache \
      postgresql17=17.12-r0 \
      postgresql17-client=17.12-r0 \
      postgresql17-contrib=17.12-r0 \
      su-exec=0.3-r0 \
      ollama=0.13.0-r0 \
      curl=8.23.0-r0 \
    && rm -rf /var/cache/apk/*

# libdvdcss must not come in with a package update or a change of the Alpine release (the engine's Dockerfile says why,
# and why this does not call apk).
RUN set -eu; \
    grep -qx P:ffmpeg /lib/apk/db/installed || { echo "cannot read the list of installed packages" >&2; exit 1; }; \
    if grep -qx P:libdvdcss /lib/apk/db/installed; then \
      echo "libdvdcss is installed; this image must not redistribute it" >&2; exit 1; \
    fi

COPY deploy/all-in-one/start.sh deploy/all-in-one/notice.sh deploy/all-in-one/embeddings.sh \
     deploy/all-in-one/mcp-stdio-bridge.mjs deploy/quickstart/initdb/01-roles.sh deploy/embeddings/fetch-model.sh \
     /opt/mirabase/all-in-one/
RUN chmod 0755 /opt/mirabase/all-in-one/start.sh /opt/mirabase/all-in-one/notice.sh

ENV MIRABASE_STORAGE_ROOT=/var/lib/mirabase
# A demo launched by docker exec does not inherit exports from the entrypoint.
ENV MIRABASE_STARTER_FORM=all-in-one
VOLUME /var/lib/mirabase
EXPOSE 4010
STOPSIGNAL SIGTERM
# start.sh runs as root only to start PostgreSQL as `postgres`; the engine, the model server and the MCP bridge run as
# `node` (su-exec).
ENTRYPOINT ["/opt/mirabase/all-in-one/start.sh"]
CMD ["serve"]
