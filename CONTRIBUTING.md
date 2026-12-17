# Contributing to OneChange

Thanks for helping. OneChange is a small, local-only tool, and contributions
should keep it that way: no uploads, no paid services, no accounts.

## Ground rules

- **Screenshots stay on the device.** Do not add network calls, analytics,
  remote fonts, CDNs or service workers to `src/`. A unit test rejects `fetch`,
  `XMLHttpRequest`, `sendBeacon`, WebSocket, EventSource, WebRTC, forms and
  service workers in the app source, and the release suite checks real traffic.
- **Measure, never guess.** Reports and the correction prompt state where pixels
  changed and how many. They must not name elements or suggest causes. The
  prompt tests check for causal words.
- **Free and offline to develop.** Tests use generated fixtures or the built-in
  sample. Do not add tests that need credentials, paid APIs or outside services.
- **Original examples only.** Sample screens and fixtures must be invented for
  this project. Do not copy real products, logos or copyrighted screenshots.
- **English UI**, written plainly, with full sentences in error messages that
  say what to do next.

## Setup

```sh
pnpm install          # or: npm install (Node.js 24+)
npm run dev
```

## Before you open a pull request

1. `npm run verify` passes. It runs the unit tests, the TypeScript check and a
   production build.
2. If you changed the UI, run the browser suites at all four widths:
   ```sh
   npm run build
   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs npm run e2e
   ```
   Look at the screenshots (`SHOTS=folder`) at 1440 and 360 px at least.
3. New behaviour has tests, including failure paths: bad input, blocked
   permissions, a worker that cannot start, and so on.
4. The README is updated when commands, limits or behaviour change. A unit test
   (`tests/release-docs.test.mjs`) checks that every npm script and the import
   limits are documented.

## Code layout and style

- `src/core/` holds pure TypeScript with no DOM access, so Node can test it
  directly (`node --test` loads the `.ts` files). Put logic here when you can.
- `src/app/` holds React components and browser-only code (canvas, files,
  workers, clipboard).
- Keep coordinates in image pixels. Convert to CSS only for display.
- Match the existing formatting. There is no formatter config yet, so keep diffs
  small and do not reformat untouched code.

## UI and accessibility

Follow `design-system/onechange/MASTER.md`, with `pages/demo.md` taking priority
for the workbench.

- Everything must work with the keyboard alone, with a visible focus outline.
- Touch targets are at least 44 px on touch screens.
- Respect `prefers-reduced-motion`. No animation is required to understand state.
- Green means the allowed region and orange means outside changes. Do not rely
  on color alone: keep the text labels and counts.
- No horizontal scrolling at 360 px. The inspection panel sits beside the canvas
  on wide screens and below it on narrow ones.

## Reporting a problem

Open an issue with the browser and version, the steps, and what you expected.
If screenshots are involved, attach invented examples that reproduce the
problem, never private or customer screens. For a wrong count, include the image
size, the regions from **Region coordinates**, and the tolerance and grouping
settings.

## License

By contributing you agree that your contribution is licensed under the
project's MIT License (see [LICENSE](LICENSE)).
