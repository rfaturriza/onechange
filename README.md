# OneChange

OneChange compares a before and an after screenshot of the same screen and shows
which pixels changed **outside** the area you meant to change. The whole thing
runs in your browser tab. Screenshots are never uploaded.

**[Try the sample diff](https://onechange-ecru.vercel.app)** · [Contribute](CONTRIBUTING.md)

[![Orange highlights show navigation changes outside the green selection around Explore trips.](docs/preview.png)](https://onechange-ecru.vercel.app)

Use it to check an edit, by a person or a coding assistant, that should have
touched one button and nothing else. Mark the intended area. Everything that
changed outside it is counted, grouped and painted orange. Then export an
annotated PNG or copy a correction prompt that lists the measured coordinates.


## Quick start

Requires Node.js 24 or later.

```sh
pnpm install          # or: npm install
npm run dev           # http://localhost:3000
```

The page opens with a built-in sample: an invented travel landing page where only
the "Explore trips" button was supposed to change, but the navigation moved too.

### Workflow

1. **Sample.** Look at the built-in example first. Switch between Before, Split,
   After and Diff, and drag the split slider or use the arrow keys.
2. **Import.** Open, drop or paste two PNG or WebP screenshots of the same size,
   before first. You can add them one at a time.
3. **Mark.** Choose **Draw allowed region** and drag across the part you meant to
   change. Use **Add exclusion** for areas that change on their own, such as clocks.
   Every box can also be edited with the keyboard or typed in under
   **Region coordinates**.
4. **Compare.** Read the inside, outside and ignored counts. Tune **Tolerance**,
   **Merge distance** and **Minimum group size**. Select a group to highlight it.
5. **Export.** Save the annotated PNG at the screenshots' actual size, or copy
   the correction prompt. Both use the same image-pixel coordinates.

### Keyboard

Everything works without a mouse. Tab reaches every control. On the drawing
surface, Enter places a centred box and Escape cancels. On a box, the arrow keys
move it, Shift moves 10 px at a time, Alt or Option with an arrow resizes it, and
Delete removes it. The app respects the reduced-motion setting of your system.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload on port 3000. |
| `npm run build` | Production build into `.next/`. |
| `npm run start` | Serves the production build (`next start`). |
| `npm test` | Unit tests in `tests/*.test.mjs` with the Node test runner. No browser, no network. |
| `npm run verify` | `npm test`, then `tsc --noEmit`, then `npm run build`. Run this before every change is handed in. |
| `npm run e2e` | Starts the production build on `127.0.0.1:3108` and runs every Playwright suite in `tests/e2e/` at 1440, 768, 390 and 360 CSS px. Run `npm run build` first. |

`npm run e2e` needs Playwright with Chromium, which is not a project dependency.
Either install it with `npm i -D playwright && npx playwright install chromium`, or
point `PLAYWRIGHT_MODULE` at an existing copy:

```sh
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs npm run e2e
npm run e2e -- release          # one suite: import, regions, export or release
SHOTS=/tmp/onechange-shots npm run e2e   # also save full-page screenshots
```

The browser suites use generated fixtures and the built-in sample only. They
need no accounts, keys or outside network access.

## Privacy: no uploads

- Images are read with browser file APIs (`Blob.slice`, `createImageBitmap`) and
  drawn into canvases in the open tab. Exported PNGs are created locally as `blob:`
  URLs.
- The app source contains no `fetch`, `XMLHttpRequest`, `sendBeacon`, WebSocket,
  EventSource, WebRTC, form submission or service worker. A unit test
  (`tests/image-import.test.mjs`) fails the build if one is added under `src/`.
- The release suite (`tests/e2e/release.e2e.mjs`) goes offline after the first
  page load, runs sample, import, mark, compare and export, and then checks every
  request, network API call and socket. Only same-origin `GET` requests for the
  page and its static files are allowed, and none may carry a body.
- The app sends no analytics or telemetry. Web fonts are not downloaded; the UI
  uses system fonts. (The Next.js command-line tool has its own anonymous usage
  telemetry during `dev` and `build`, unrelated to your screenshots. Turn it off
  with `npx next telemetry disable`.)

## Offline use and limitations

OneChange is a browser app served by Next.js. It is not an installable offline
app.

- **First load needs the server.** Start `npm run dev` or `npm run start` on your
  machine and open the page. After it has loaded, import, marking, comparison,
  export and copying keep working with the network switched off.
- **No offline reload.** There is no service worker. Reloading while the server
  is stopped fails, and all work in the tab is lost.
- **Larger comparisons and offline.** Pairs of 1 megapixel or more run in a
  background worker whose script loads the first time it is needed. If the
  connection to the local server is gone by then, the worker cannot start and the
  comparison runs on the main thread instead. The numbers are the same, but the
  page may pause briefly, and the panel shows "The background worker stopped, so
  this comparison ran on the main thread."
- **Nothing is saved.** Imported images, regions and settings live only in the
  tab. Export a PNG or copy the prompt before you close it.
- **Formats and limits.** PNG and WebP only, detected from the file bytes. Each
  file can be up to 8 MB, 6 MP and 6000 px per side. Both images must have
  exactly the same width and height. There is no automatic resizing or alignment.
- **Clipboard.** The **Paste** button needs browser permission to read images
  from the clipboard. If it is blocked, press Ctrl+V or ⌘V instead. **Copy prompt**
  falls back to selecting the text so you can copy it by hand.
- **`demo.html`.** The single-file demo in the project root is a snapshot from
  an earlier build (the first interactive demo). It has basic open and export
  controls but no paste, size guards, exclusions, grouping, worker or correction
  prompt. Regenerate it from the current app before sharing it.

## Getting consistent screenshots

The comparison is exact, so differences in how screenshots are taken show up as
changes. Capture both images the same way:

- Use the same browser, window size, zoom level and device pixel ratio. On a
  laptop, a 2× display gives images twice the CSS size.
- Scroll to the same position, or capture the full page both times.
- Wait until fonts, images and lazy content have loaded and animations have
  finished. Turn on reduced motion if the page supports it.
- Keep the mouse pointer, hover states, focus rings and the text caret out of
  the shot, or in the same state in both.
- Freeze data that changes on its own: clocks, relative dates, counters,
  avatars, ads and carousels. If you cannot, mark those areas as exclusions.
- Save as PNG or lossless WebP. Lossy WebP or images converted from JPEG add
  compression noise around edges.
- Use the same theme, language and signed-in state, and the same scrollbars.

## False positives and what they mean

OneChange reports measured pixel differences. It does not know what a button or
a menu is, and it never guesses why something changed. Some reported changes are
not real edits:

| You see | Likely source | What to do |
| --- | --- | --- |
| Faint speckles along text and edges | Anti-aliasing, subpixel text rendering or GPU dithering that differs between captures | Raise **Tolerance** a little (default 12 of 255) and compare again. |
| Many small dots across photos or gradients | Lossy compression noise | Recapture as PNG. Raising tolerance also helps. |
| A block that always changes, such as a clock or banner | Dynamic content | Add an exclusion over it. Ignored pixels are counted separately. |
| Two thin strips at the top and bottom of an element | The element moved by a few pixels | Usually a real layout shift. Lower **Merge distance** to see the strips separately. |
| Changes across the whole image | Different zoom, scroll position or pixel ratio | Recapture with identical settings (see above). |

Fewer reports are not proof that nothing changed:

- A change smaller than the tolerance is not counted. Set **Tolerance** to 0 to
  see every difference.
- Changes inside an exclusion are counted only as ignored.
- Groups below **Minimum group size** are left out of the list, overlay boxes and
  prompt, but their pixels are still counted and the panel says how many were
  left out.
- Fully transparent pixels are compared as transparent, whatever their hidden
  color values are.

Check the Diff view yourself before acting on the correction prompt.

## Project layout

```text
src/core/      Pure TypeScript: import checks, pixel comparison, regions,
               grouping, analysis and the correction prompt. No DOM, no network.
src/app/       Next.js app: the workbench UI, decoding, the worker and export.
tests/         Unit tests for src/core (npm test).
tests/e2e/     Playwright suites (npm run e2e).
design-system/ UI rules: MASTER.md and pages/demo.md.
scripts/e2e.mjs  Runs the browser suites against a local production server.
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Released under the [MIT License](LICENSE).
