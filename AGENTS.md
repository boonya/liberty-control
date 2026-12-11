# Repository Guide

Liberty Control is a React Native Android app for controlling and viewing status from Liberty 5 Bluetooth earbuds, including multipoint features and a home-screen widget.

- **App/UI:** `src/App.tsx`, `src/LibertyWidget.tsx`, and `src/useLiberty5.ts` implement the React Native app, widget UI, and state hook. Supporting bridge and protocol logic lives in `src/liberty5Bridge.ts`, `src/nativeLiberty5.ts`, and `src/multipointHosts.ts`.
- **Native integration:** `android/app/src/main/java/com/liberty5control/` contains the Android Bluetooth bridge, transport, protocol, and widget provider.
- **Tests and docs:** Unit/component tests are colocated next to their source files under `src/` (`*.test.tsx`); Android JVM tests also cover behavior. `docs/` contains integration and protocol notes. GitHub Actions workflows live in `.github/workflows/`.

## Agent contribution rules

- Before running Node.js or npm commands, check `package.json` `engines` and use matching Node.js and npm versions
- Run `npm run verify` before every `git push`. Fix all existing errors before pushing; if you cannot, stop and report them. Never push with errors unless explicitly asked to do so.
- Never build the app locally. Use the GitHub build workflow, selecting the branch or commit to build.
