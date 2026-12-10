# Liberty 5 Control

Bare React Native + TypeScript для Android. Перший екран показує «Навушники не вибрано»; кнопка «Вибрати навушники» відкриває порожній екран вибору. Кнопка «Назад» і системна дія Android Back повертають на головний екран. Bluetooth, запитів дозволів та імітації підключення немає.

## Простий Android-віджет (1.1)

На головному екрані Android затисніть порожнє місце → **Віджети** →
**Liberty 5 Control** → додайте віджет. Він показує «Не підключено» у
локалі uk (англійською — «Not connected») і відкриває застосунок натисканням.
Нативний AppWidget не запускає React Native у фоні, не опитує Bluetooth і
не має періодичних оновлень.

Ручна перевірка: оновіть наявну тестову збірку без видалення, додайте
віджет через лаунчер, перевірте статус і натисніть на віджет із закритим
застосунком. Повторіть, якщо застосунок уже відкрито у фоновому режимі.

## Зафіксовані версії

- Шаблон `@react-native-community/template@0.86.3`, React Native `0.86.3`, React `19.2.3`, RN Community CLI `20.1.0`.
- Node.js `24.22.1` (`.nvmrc`; вимога шаблону — не нижче `22.11.0`), npm `11.19.1`. Залежності зафіксовано в `package-lock.json`.
- JDK `17` (локально Azul Zulu `17.0.19`), Gradle `9.3.1` з Wrapper і SHA-256 дистрибутива.
- Android SDK Platform `36`, revision `2` (compile/target), мінімальний API `24`, Build Tools `36.0.0` (для залежностей також `35.0.0`), NDK `27.1.12297006`, CMake `3.22.1`. Локальні Command-line Tools `19.0` (`13114758`), Platform Tools `37.0.3` для ADB.

## Перевірки та APK

З кореня репозиторію, з Node із `.nvmrc` у `PATH`:

```sh
export npm_config_cache="$PWD/.tooling/npm"
npm ci
npm run lint
npm run typecheck
npm test -- --runInBand
./scripts/build-test-apk.sh
```

Скрипт використовує `JAVA_HOME` та `ANDROID_HOME` (або `ANDROID_SDK_ROOT`), якщо вони задані. Інакше він шукає JDK у `.tooling/jdk`, SDK — у `.tooling/android-sdk`. Для підготовки SDK встановіть наведені пакети через `sdkmanager` і підтвердьте ліцензії SDK:

```sh
export JAVA_HOME="$PWD/.tooling/jdk"
export ANDROID_HOME="$PWD/.tooling/android-sdk"
export ANDROID_USER_HOME="$PWD/.tooling/android-user"
export TMPDIR="$PWD/.tooling/tmp"
mkdir -p "$ANDROID_USER_HOME" "$TMPDIR"
SDKMANAGER="$ANDROID_HOME/cmdline-tools/19.0/bin/sdkmanager"
"$SDKMANAGER" --sdk_root="$ANDROID_HOME" --licenses
"$SDKMANAGER" --sdk_root="$ANDROID_HOME" --install \
  'platforms;android-36' 'build-tools;36.0.0' 'build-tools;35.0.0' 'ndk;27.1.12297006' 'cmake;3.22.1' 'platform-tools'
```

APK: `android/app/build/outputs/apk/release/app-release.apk` (ARM64 + x86-64).
Це **тестовий release**, підписаний окремим локальним ключем, який скрипт створює в `.tooling/signing/`. Не використовуйте цей ключ для публікації. APK містить Hermes/JS bundle, тому для запуску не потрібен Metro; Metro використовується лише для пакування під час збірки. Ключ, APK і кеші виключено з Git.

Перевірити підпис і наявність бандла:

```sh
apk=android/app/build/outputs/apk/release/app-release.apk
PATH="$JAVA_HOME/bin:$PATH" "$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose "$apk"
unzip -l "$apk" assets/index.android.bundle
```

Запуск на підключеному пристрої без Metro:

```sh
ADB="$ANDROID_HOME/platform-tools/adb"
"$ADB" devices -l
"$ADB" install -r android/app/build/outputs/apk/release/app-release.apk
"$ADB" shell am start -n com.liberty5control/.MainActivity
```

Для ручної перевірки відкрийте вибір, поверніться кнопкою «Назад», потім знову відкрийте вибір і поверніться системною дією Back. Наявність бандла в APK не підтверджує запуск на Android 17.

## Результат RN-01

Пройшли ESLint, TypeScript, обидва тести навігації та `:app:assembleRelease`.
У готовому APK перевірено підпис (APK Signature Scheme v2), Hermes-бандл
`assets/index.android.bundle` та ABI `arm64-v8a` / `x86_64`. Запуск на телефоні,
зокрема на Android 17, не перевірявся: пристрій не підключено до сервера.
