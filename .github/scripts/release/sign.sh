#!/bin/bash
# Signs (or, offline, checks the owner's signature of) exactly the built APK and bundle, writes
# the version description and hands on only the result, never the key. Env: REAL, TAG, COMMIT,
# ROUTE, BUNDLE_KEY, UPLOAD_EXPECTED; writes sum_package, sum_bundle, sum_data.
set -euo pipefail
# Pinned instead of “the newest of the image”; other bytes abort. To raise: take the sums from the log.
TOOLS="$ANDROID_HOME/build-tools/37.0.0"
printf '%s  %s\n' \
  0859ed6e59d3ded7519cd6e6409c0d9ce914af0e09dadc2dce7965ee2e991852 "$TOOLS/zipalign" \
  2defad215d7ff52968a409cde528cdaef7918b115e276b8e3378ca7a178e4180 "$TOOLS/lib/apksigner.jar" \
  | sha256sum -c -
APKSIGNER=(java -jar "$TOOLS/lib/apksigner.jar")
IN_DIR="$RUNNER_TEMP/input"
OUT_DIR="$RUNNER_TEMP/output"
mkdir -p "$OUT_DIR/apk/release" "$OUT_DIR/bundle/release"
APK_OUT="$OUT_DIR/apk/release/BrickInventory.apk"
S="$RUNNER_TEMP/keys"
trap 'rm -rf "$S"' EXIT
if [ "$ROUTE" = offline ]; then
  O="$RUNNER_TEMP/offline"
  install -m 644 "$O/BrickInventory.apk" "$APK_OUT"
  install -m 644 "$O/app-release.aab" "$RUNNER_TEMP/bundle.aab"
  "$TOOLS/zipalign" -c -P 16 4 "$APK_OUT"
  # The same entries with the same bytes (CRC, size) as built; only the signature may be added,
  # for the bundle the JAR signature under META-INF.
  entries() {
    unzip -lv "$1" | awk 'NR > 3 && NF >= 8 && $1 ~ /^[0-9]+$/ {
      n = $8; for (i = 9; i <= NF; i++) n = n " " $i; print $1, $7, n }' | sort
  }
  JAR='^[0-9]+ [0-9a-f]{8} META-INF/([^/]+[.](SF|RSA|EC|DSA)|MANIFEST[.]MF)$'
  if ! diff <(entries "$IN_DIR/apk/release/app-release-unsigned.apk") <(entries "$APK_OUT"); then
    echo "::error::The offline signed APK is not the built state (or carries a v1 signature). Nothing is published."
    exit 1
  fi
  if ! diff <(entries "$IN_DIR/bundle/release/app-release.aab" | grep -Ev "$JAR") \
            <(entries "$RUNNER_TEMP/bundle.aab" | grep -Ev "$JAR"); then
    echo "::error::The offline signed app bundle is not the built state. Nothing is published."
    exit 1
  fi
else
  KS="$S/signing.jks"
  KS_PASS=$(cat "$S/ks_pass"); KEY_PASS=$(cat "$S/key_pass"); KEY_ALIAS=$(cat "$S/alias")
  export KS_PASS KEY_PASS
  # Align BEFORE signing; -P 16 keeps native libraries on 16 KB pages.
  "$TOOLS/zipalign" -f -P 16 4 "$IN_DIR/apk/release/app-release-unsigned.apk" "$RUNNER_TEMP/aligned.apk"
  # v1 (JAR) needs no device from minSdk 30; v3 carries a later key rotation.
  "${APKSIGNER[@]}" sign --min-sdk-version 30 --ks "$KS" --ks-pass env:KS_PASS --ks-key-alias "$KEY_ALIAS" \
    --key-pass env:KEY_PASS --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true \
    --out "$APK_OUT" "$RUNNER_TEMP/aligned.apk"
  install -m 644 "$IN_DIR/bundle/release/app-release.aab" "$RUNNER_TEMP/bundle.aab"
  # Play re-signs the app itself and knows only the upload key: whoever loses it does not lose the app.
  if [ "$BUNDLE_KEY" = upload ]; then
    KS="$S/upload.jks"; KS_PASS=$(cat "$S/upload_ks_pass"); KEY_PASS=$(cat "$S/upload_key_pass"); KEY_ALIAS=$(cat "$S/upload_alias")
  fi
  jarsigner -keystore "$KS" -storepass:env KS_PASS -keypass:env KEY_PASS "$RUNNER_TEMP/bundle.aab" "$KEY_ALIAS" >/dev/null
fi
"${APKSIGNER[@]}" verify --print-certs "$APK_OUT" > "$RUNNER_TEMP/certificate.txt"
head -3 "$RUNNER_TEMP/certificate.txt"
if ! jarsigner -verify "$RUNNER_TEMP/bundle.aab" | grep -q '^jar verified'; then
  echo "::error::The app bundle is not (validly) signed. Nothing is published."
  exit 1
fi
install -m 644 "$IN_DIR/apk/release/output-metadata.json" "$OUT_DIR/apk/release/output-metadata.json"

# The upload key differs from the app key and, if one is stored, is exactly that one.
APK_CERT=$(grep -Eo 'certificate SHA-256 digest: [0-9a-f]{64}' "$RUNNER_TEMP/certificate.txt" | head -1 | awk '{print $NF}' || true)
AAB_CERT=$(keytool -printcert -jarfile "$RUNNER_TEMP/bundle.aab" | sed -nE 's/^[[:space:]]*SHA256: ([0-9A-F:]+)$/\1/p' | head -1 | tr -d ':' | tr 'A-F' 'a-f')
if [ -z "$APK_CERT" ] || [ -z "$AAB_CERT" ]; then
  echo "::error::The certificate of APK or bundle could not be read. Nothing is signed."
  exit 1
fi
if [ "$BUNDLE_KEY" = upload ] && [ "$AAB_CERT" = "$APK_CERT" ]; then
  echo "::error::The app bundle carries the app key, not the upload key. Nothing is signed."
  exit 1
fi
EXPECTED=$(printf '%s' "${UPLOAD_EXPECTED:-}" | tr -d ': ' | tr 'A-F' 'a-f')
if [ "$ROUTE" != probe ] && [ "$BUNDLE_KEY" = upload ] && [ -n "$EXPECTED" ] && [ "$AAB_CERT" != "$EXPECTED" ]; then
  echo "::error::The app bundle carries the certificate $AAB_CERT, stored is ANDROID_UPLOAD_ZERT_SHA256=$EXPECTED. Nothing is signed."
  exit 1
fi

# No app reads this description (updates come through Google Play); it is the workflow's own
# record of the published versionCode (version-above.sh) and is attested with the APK.
META="$IN_DIR/apk/release/output-metadata.json"
V_CODE=$(jq -r '.elements[0].versionCode' "$META")
ISSUED=$(date -u +%s)
jq -n --argjson code "$V_CODE" --arg name "$(jq -r '.elements[0].versionName' "$META")" \
      --arg commit "$COMMIT" \
      --arg url "https://github.com/$GITHUB_REPOSITORY/releases/download/$TAG/BrickInventory-${V_CODE}.apk" \
      --argjson size "$(stat -c%s "$APK_OUT")" --arg sha "$(sha256sum "$APK_OUT" | cut -d' ' -f1)" \
      --argjson issued "$ISSUED" --argjson valid "$((ISSUED + 7 * 86400))" \
      '{versionCode:$code, versionName:$name, commit:$commit, apkUrl:$url, apkSize:$size, apkSha256:$sha,
        ausgestellt:$issued, gueltigBis:$valid}' \
      > "$OUT_DIR/version-daten.json"

if [ "$REAL" = "true" ]; then
  install -m 644 "$RUNNER_TEMP/bundle.aab" "$OUT_DIR/bundle/release/app-release.aab"
  echo "signed ($ROUTE)"
else
  install -m 644 "$IN_DIR/bundle/release/app-release.aab" "$OUT_DIR/bundle/release/app-release.aab"
  echo "Probe signature succeeded; the probe-signed APK is checked, nothing is published."
fi
{
  echo "sum_package=$(sha256sum "$APK_OUT" | cut -d' ' -f1)"
  echo "sum_bundle=$(sha256sum "$OUT_DIR/bundle/release/app-release.aab" | cut -d' ' -f1)"
  echo "sum_data=$(sha256sum "$OUT_DIR/version-daten.json" | cut -d' ' -f1)"
} >> "$GITHUB_OUTPUT"
# A probe-signed APK lies non-installable in the artifact: a link to it would hand out foreign
# code under the project's name.
if [ "$REAL" != "true" ]; then
  mv "$APK_OUT" "$OUT_DIR/apk/release/BrickInventory.apk.probe-nicht-installieren"
fi
