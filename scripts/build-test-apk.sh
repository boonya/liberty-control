#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
project="$PWD"
export JAVA_HOME="${JAVA_HOME:-$project/.tooling/jdk}"
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$project/.tooling/android-sdk}}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_USER_HOME="$project/.tooling/android-user"
export GRADLE_USER_HOME="$project/.tooling/gradle"
export TMPDIR="$project/.tooling/tmp"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

mkdir -p "$TMPDIR" "$ANDROID_USER_HOME" "$project/.tooling/signing"
key="$project/.tooling/signing/liberty-control-test.keystore"
if [[ ! -f "$key" ]]; then
  (umask 077
    "$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$key" \
      -storepass android -keypass android -alias androiddebugkey \
      -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Liberty 5 Local Test'
  )
fi

cd android
# Release bundles Hermes bytecode and does not use a Metro dev server at runtime.
./gradlew --no-daemon --max-workers=1 \
  '-Dorg.gradle.jvmargs=-Xmx1024m -XX:MaxMetaspaceSize=512m -XX:+UseSerialGC' \
  -Pkotlin.compiler.execution.strategy=in-process \
  -PreactNativeArchitectures=arm64-v8a,x86_64 :app:assembleRelease
