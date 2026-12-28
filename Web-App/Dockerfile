# Node 26: supported until 30.04.2029, a year longer than 24. The same major version
# stands in both FROM lines, in .github/workflows/web-ci.yml and in .nvmrc;
# test/build-tooling.test.js keeps them together. After a change, create one preview:
# sharp has no fallback, so a missing binary for this version stops the server at start.
FROM node:26-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216 AS builder

WORKDIR /app

# No build tools (python3/make/g++): no package builds from C++ sources; sharp, esbuild
# and @node-rs/argon2 load prebuilt binaries (musl too, without an install script). If a
# new dependency needs node-gyp, `npm ci` fails with "gyp ERR! find Python" and
# `RUN apk add --no-cache python3 make g++` comes back (test/dockerfile.test.js warns first).

# With the lockfile, otherwise every build resolves the dependencies anew.
COPY package.json package-lock.json ./
# scripts/ for the build steps (build-ts, version, build-frontend).
COPY scripts/ ./scripts/
# npm ci stops when package.json and lockfile disagree. With devDependencies, because the
# build needs esbuild (prune below removes them). Install scripts run for esbuild only:
# otherwise a compromised package in the tree would run code during the build
# (test/dockerfile.test.js checks the list).
RUN npm ci --ignore-scripts && npm rebuild esbuild

# ── TypeScript → JavaScript ────────────────────────────────────────────────────
# esbuild only strips the types, file by file; CI type-checks (`npx tsc --noEmit`). The whole
# context instead of a folder list: SRC_DIRS in scripts/build-ts.js alone says which folders
# are built; .dockerignore keeps out what does not belong (data, secrets, tests).
COPY . .
# Output to dist/: only that goes into the runtime image, no .ts source. The version comes
# as a build argument (docker-publish.yml) because the context has no .git; without it
# dist/version.json says "unbekannt".
ARG APP_VERSION=
# The commit time for dist/version.json (scripts/version.js); buildx passes it from the environment.
ARG SOURCE_DATE_EPOCH
RUN APP_VERSION="$APP_VERSION" node scripts/build-ts.js --outdir dist

# Frontend into the web root dist/public: copies of public/, the pages and one ES module plus chunks
# for the parts loaded on demand (scripts/build-frontend.js). Then every stylesheet, the themes and the
# scripts outside the bundle are minified there (--minify-static); public/ stays as in the repository.
RUN node scripts/build-frontend.js && node scripts/build-frontend.js --minify-static

# Brotli and gzip beside every text file in dist/public, after its last change above: the server sends
# them as they are (src/http/precompressed.ts) instead of compressing on every request.
RUN node scripts/precompress.js

# Drop devDependencies before node_modules goes into the runtime image; only here,
# because esbuild was needed until now.
RUN npm prune --omit=dev --ignore-scripts && npm cache clean --force

# ── Runtime Stage ──────────────────────────────────────────────────────────────
# The same line as in the build stage above.
FROM node:26-alpine@sha256:8996bb5821d62a8fd9bb27c1cb07462f3fdce6e47d640c6a881ead0b064ce216

WORKDIR /app

# su-exec drops the privileges. Pinned version (Alpine 3.24 of the base image): a new base
# image with another version fails here visibly instead of switching silently.
# apk notes the time of day in its log; without removing it in the same layer no two builds are equal
# (docs/REPRODUCIBLE-BUILDS.md).
RUN apk add --no-cache su-exec=0.3-r0 && rm -f /var/log/apk.log
# OpenSSL and BusyBox with the fixes for CVE-2026-124709/-107494 and CVE-2026-140044 until
# the base image ships them; the version bound fails the build visibly instead of silently
# installing an older one.
RUN apk add --no-cache 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
 && rm -f /var/log/apk.log
# At runtime only `node` starts; npm, corepack and yarn of the base image would bring
# foreign packages with their own vulnerabilities into the image (Trivy).
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# Fixed IDs: `adduser -S` takes the next free system UID, and a changed base image moved it from
# 100 to 101 — files under ./data written with umask 077 became unreadable for the server. 101/102
# are what installations have since then. Taken IDs stop the build instead of shifting again.
# adduser writes today's date into /etc/shadow; the account has no password, so the field is emptied
# and a build on another day gives the same image.
RUN if grep -q '^[^:]*:[^:]*:101:' /etc/passwd || grep -q '^[^:]*:[^:]*:102:' /etc/group; then \
      echo "UID 101 or GID 102 is taken in the base image: brickinv would get other IDs than ./data." >&2; exit 1; \
    fi \
 && addgroup -S -g 102 brickinv && adduser -S -u 101 -G brickinv brickinv \
 && sed -i 's/^\(brickinv:!:\)[0-9]*:/\1:/' /etc/shadow \
 && grep -q '^brickinv:!::' /etc/shadow \
 && [ "$(id -u brickinv):$(id -g brickinv)" = "101:102" ]

# node_modules without devDependencies from the build stage; a second npm ci would cost
# another registry round for the same packages.
COPY --from=builder /app/node_modules ./node_modules
# dist/ holds the server and the web root (dist/public); the sources under public/ are not needed.
COPY --from=builder /app/dist ./dist/
COPY --from=builder /app/package.json ./package.json
# The LEGO card layout for vouchers without an uploaded original (src/vouchers/templatePdf.ts).
COPY --from=builder /app/assets ./assets/

COPY docker-entrypoint.sh create-keys.sh data-permissions.sh ./
RUN chmod +x docker-entrypoint.sh

# ── App ───────────────────────────────────────────────────────────────────────
ENV NODE_ENV=production
ENV PORT=3000
ENV NODE_OPTIONS="--max-old-space-size=384"
# No ROLE default: compose.yaml sets ROLE=web and ROLE=jobs per service, and a process without ROLE runs
# combined, which the start refuses without ROLE_COMBINED_CONFIRMED=1 (configChecks.ts).

# ── Database ───────────────────────────────────────────────────────────────────
ENV PGHOST=postgres
ENV PGPORT=5432
ENV PGUSER=brickinventory
# No PGPASSWORD: an ENV stands in every copy of the image (docker inspect).
# compose.yaml passes it in as a file (PGPASSWORD_FILE, ./secrets/).
ENV PGDATABASE=brickinventory

# ── DB connection pool ────────────────────────────────────────────────────────
# PG_POOL_MAX is deliberately unset: the default in db/database.ts (15 per process) is
# enough for web and jobs. Whoever changes it sets it visibly in compose.yaml.
ENV PG_STMT_MS=30000

EXPOSE 3000

USER brickinv

CMD ["./docker-entrypoint.sh"]
