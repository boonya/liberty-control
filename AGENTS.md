# Repository Guide

Liberty Control is a React Native Android app for controlling and viewing status from Liberty 5 Bluetooth earbuds, including multipoint features and a home-screen widget.

- **React Native source:** The root `index.js` registers `src/app.tsx` (app shell and navigation) and `src/widget/index.tsx` (Android widget entry point). Put screen modules in `src/screens/`, UI components in `src/components/`, all icon sources and assets in the flat `src/icons/` directory, and shared types, logic, hooks, and RN bridge adapters in `src/shared/`. Widget-specific code stays in `src/widget/`.
- **File names:** Use kebab-case per ESLint. Do not repeat the directory category in module names: use `src/screens/multipoint.tsx`, not `multipoint-screen.tsx`, and omit redundant `component` or `icon` in the respective directories.
- **Android native:** `android/` contains the native Android code (Bluetooth bridge, transport, protocol, and widget provider) under `android/app/src/main/java/dev/boonya/libertycontrol/`.
- **Tests:** JS/TS unit and component tests live next to the module they cover as `<name>.test.ts` or `<name>.test.tsx`. Integration tests that exercise multiple modules live in the root `tests/` directory as `<name>.spec.ts` or `<name>.spec.tsx`. Android JVM tests stay in the Android test source sets.
- `docs/` contains integration and protocol notes
- GitHub Actions workflows live in `.github/workflows/`

## Agent contribution rules

- Start work from the fresh default branch of the remote repository (fetch the remote and branch off the current `origin/<default>`) unless another base is explicitly requested.
- Before running Node.js or npm commands, check `package.json` `engines` and use matching Node.js and npm versions
- Run `npm run verify` before every `git push`. Fix all existing errors before pushing; if you cannot, stop and report them. Never push with errors unless explicitly asked to do so.
- Never build the app locally. Use the GitHub build workflow, selecting the branch or commit to build.
