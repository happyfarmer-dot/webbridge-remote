#!/usr/bin/env bash
set -euo pipefail

# Fast, zero-network-dependency Android SDK APK builder (uses official aapt2 + javac + d8 + zipalign + apksigner)
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_SDK="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="${ANDROID_SDK}/build-tools/35.0.0"
PLATFORM_JAR="${ANDROID_SDK}/platforms/android-35/android.jar"

APP_DIR="${ROOT_DIR}/android/app"
BUILD_DIR="${ROOT_DIR}/android/build-sdk"
OUT_DIR="${ROOT_DIR}/dist"

rm -rf "${BUILD_DIR}"
mkdir -p "${BUILD_DIR}/res_compiled" "${BUILD_DIR}/gen" "${BUILD_DIR}/classes" "${BUILD_DIR}/dex" "${OUT_DIR}"

echo "[1/6] Refreshing web assets..."
node "${ROOT_DIR}/shared/build.mjs"

echo "[2/6] Compiling Android resources with aapt2..."
"${BUILD_TOOLS}/aapt2" compile --dir "${APP_DIR}/src/main/res" -o "${BUILD_DIR}/res_compiled/res.zip"

echo "[3/6] Linking resources & assets..."
"${BUILD_TOOLS}/aapt2" link \
  -o "${BUILD_DIR}/unsigned.apk" \
  -I "${PLATFORM_JAR}" \
  --manifest "${APP_DIR}/src/main/AndroidManifest.xml" \
  -A "${APP_DIR}/src/main/assets" \
  --java "${BUILD_DIR}/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 35 \
  --version-code 1 \
  --version-name "1.0.0" \
  --auto-add-overlay \
  "${BUILD_DIR}/res_compiled/res.zip"

echo "[4/6] Compiling Java sources..."
javac --release 11 \
  -cp "${PLATFORM_JAR}" \
  -d "${BUILD_DIR}/classes" \
  "${BUILD_DIR}/gen/com/webbridge/remote/R.java" \
  "${APP_DIR}/src/main/java/com/webbridge/remote/MainActivity.java"

echo "[5/6] Converting bytecode to DEX with d8..."
"${BUILD_TOOLS}/d8" \
  --min-api 24 \
  --lib "${PLATFORM_JAR}" \
  --output "${BUILD_DIR}/dex" \
  $(find "${BUILD_DIR}/classes" -name "*.class")

(cd "${BUILD_DIR}/dex" && zip -q -u "${BUILD_DIR}/unsigned.apk" classes.dex)

echo "[6/6] Aligning & signing APK (v1 + v2 + v3)..."
"${BUILD_TOOLS}/zipalign" -f -p 4 "${BUILD_DIR}/unsigned.apk" "${BUILD_DIR}/aligned.apk"

KEYSTORE="${ROOT_DIR}/android/webbridge-release.keystore"
if [ ! -f "${KEYSTORE}" ]; then
  keytool -genkeypair -v \
    -keystore "${KEYSTORE}" \
    -alias webbridge \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass webbridge2026 -keypass webbridge2026 \
    -dname "CN=WebBridge Remote, OU=Mobile, O=WebBridge, L=Taipei, ST=TW, C=TW" >/dev/null 2>&1
fi

FINAL_APK="${OUT_DIR}/WebBridge-Remote-v1.0.0.apk"
"${BUILD_TOOLS}/apksigner" sign \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --ks "${KEYSTORE}" \
  --ks-key-alias webbridge \
  --ks-pass pass:webbridge2026 \
  --key-pass pass:webbridge2026 \
  --out "${FINAL_APK}" \
  "${BUILD_DIR}/aligned.apk"

"${BUILD_TOOLS}/apksigner" verify --verbose "${FINAL_APK}" | head -n 6
ls -lh "${FINAL_APK}"
