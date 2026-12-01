#!/bin/bash
# Signs IMAGE@DIGEST keyless: the signature binds the digest from the push (not a tag resolved
# later) to this workflow on main; --recursive covers every platform in the index.
set -euo pipefail
case "$DIGEST" in (sha256:*) ;; (*) echo "::error::No digest from the push ($DIGEST)"; exit 1 ;; esac
cosign sign --yes --recursive "$IMAGE@$DIGEST"
echo "Signiert: $IMAGE@$DIGEST" >> "$GITHUB_STEP_SUMMARY"
echo "digest=$DIGEST" >> "$GITHUB_OUTPUT"
