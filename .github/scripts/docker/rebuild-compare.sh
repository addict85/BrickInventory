#!/bin/bash
# Builds Web-App/Dockerfile twice for linux/amd64 on two fresh builders, as docker-publish.yml does (commit
# time as SOURCE_DATE_EPOCH, rewrite-timestamp, no cache), and compares the image digests. On a difference
# diffoscope writes $RUNNER_TEMP/diffoscope.html. Run from the repository root.
set -euo pipefail
SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
export SOURCE_DATE_EPOCH
OUT="$RUNNER_TEMP/rebuild"
mkdir -p "$OUT"
for n in 1 2; do
  docker buildx create --name "rebuild-$n" --driver docker-container >/dev/null
  docker buildx build --builder "rebuild-$n" --no-cache --platform linux/amd64 \
    --provenance=false --sbom=false --build-arg APP_VERSION=rebuild \
    --metadata-file "$OUT/meta-$n.json" \
    --output "type=oci,dest=$OUT/image-$n.tar,rewrite-timestamp=true" \
    -f Web-App/Dockerfile Web-App
  docker buildx rm "rebuild-$n" >/dev/null
done
A=$(jq -r '."containerimage.digest"' "$OUT/meta-1.json")
B=$(jq -r '."containerimage.digest"' "$OUT/meta-2.json")
if [ "$A" = "$B" ] && [[ "$A" =~ ^sha256:[0-9a-f]{64}$ ]]; then
  echo "Reproduziert: App-Image $A (SOURCE_DATE_EPOCH=$SOURCE_DATE_EPOCH)" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi
echo "::error::Two builds of one commit gave $A and $B; diffoscope report in the artifact."
diffoscope --html "$RUNNER_TEMP/diffoscope.html" --max-report-size 20000000 "$OUT/image-1.tar" "$OUT/image-2.tar" || true
exit 1
