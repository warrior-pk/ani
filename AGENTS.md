# Repository Guidelines

## Project Structure & Module Organization

This Chrome Manifest V3 extension is built from TypeScript and loaded unpacked from `build/` after `npm run build`. TypeScript lives in `background/`, `content/`, `offscreen/`, and `popup/`; compiled JavaScript and staged runtime assets are generated under `build/` and are not checked in. Converters are in `popup/converters/`; platform adapters are in `content/platforms/`. `vendor/` contains third-party engines. `tools/test/` holds test harnesses and fixtures, and `docs/` holds architecture and format notes.

## Build, Test, and Development Commands

- `npm install` installs development-only test dependencies; run `node tools/test/make-fixtures.mjs` after setup.
- `npm run build` compiles TypeScript and stages a loadable extension in `build/`.
- `npm run clean` removes generated build output.
- `npm run typecheck` checks TypeScript without emitting files; `npm run lint` runs Oxlint.
- `npm test` builds, runs converter/pipeline tests, and checks packaging integrity.
- `npm run test:browser` runs the headless Chromium harness; `npm run test:extension` loads the extension and exercises its offscreen pipeline.
- `npm run test:all` runs typecheck, lint, and all test suites. `npm run check` builds, then runs typecheck, lint, and syntax checks.

## Coding Style & Naming Conventions

Use TypeScript, two-space indentation, semicolons, and single quotes, matching nearby files. Converters follow `convert(file, ctx)` and export `extensions` where applicable. Access browser libraries through `popup/converters/engines.ts`. Run `npm run build` after TypeScript changes and load `build/` in Chrome. Do not edit `vendor/` manually; use the vendor tooling for intentional dependency updates.

## Testing Guidelines

Add focused cases in `tools/test/` for converter behavior, errors, and output boundaries. Use `npm test` for Node and packaging checks, `npm run test:browser` for browser-engine or UI integration changes, and `npm run test:extension` for manifest/offscreen changes. The lint config ignores generated JavaScript and vendored code; `debugger` is an error.

## Commits and Pull Requests

No Git history is available to establish a commit convention. Use short imperative subjects, such as `Add EPUB metadata extraction`. Pull requests should describe behavior and format limitations, list checks, and include screenshots for UI changes. Do not commit generated JavaScript; update `docs/FORMATS.md` when support or limitations change.

## Architecture and Privacy

Keep file intake in the chat page and conversion offscreen; the toolbar popup is settings-only. Preserve local processing, partial-extraction warnings, and full Markdown copy/download. Do not transmit file contents over the network without an explicit product decision and privacy documentation.

## Agent skills

### Issue tracker

Issues and specs live as Markdown under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Use the single-context layout with root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
