"use client";
import { useEffect, useRef, useState } from "react";
import {
  ScanLine,
  ArrowLeftRight,
  Download,
  RotateCcw,
  ShieldCheck,
  ImagePlus,
  Scan,
  Check,
  TriangleAlert,
  ClipboardPaste,
  X,
  Upload,
  LoaderCircle,
  EyeOff,
  Trash2,
  Copy,
  Cpu,
} from "lucide-react";
import { sample, requested } from "./sample";
import { MAX_EXCLUSIONS, clampRect, type Rect, type Size } from "../core/regions";
import { GAP, MIN_PIXELS } from "../core/groups";
import { prefersWorker } from "../core/analyze";
import { correctionPrompt, PROMPT_GROUPS } from "../core/prompt";
import { useComparison } from "./useComparison";
import { drawGroups, drawRegions, paintOverlay, toPng, unit } from "./annotate";
import RegionLayer, { regionLabel, type Kind, type RegionId } from "./RegionLayer";
import {
  ImportError,
  LIMITS,
  checkCount,
  checkPair,
  formatBytes,
} from "../core/image-import";
import { decodeImage, release, type ImportSource, type Loaded } from "./decode";

type Box = Rect;
type Pair = [HTMLCanvasElement, HTMLCanvasElement];
type Field = "x" | "y" | "width" | "height";
const FIELDS: Field[] = ["x", "y", "width", "height"];

// Numeric controls for a box. Typing is free-form; valid numbers apply at once
// (clamped to the image) and the field resyncs with the stored value on blur.
function RectFields(props: {
  legend: string;
  rect: Rect;
  size: Size;
  onChange(rect: Rect): void;
  children?: React.ReactNode;
}) {
  const [editing, setEditing] = useState<{ k: Field; text: string }>();
  return (
    <fieldset className="coords">
      <legend>{props.legend}</legend>
      {FIELDS.map((k) => (
        <label key={k}>
          {k}
          <input
            type="number"
            inputMode="numeric"
            step={1}
            min={k === "x" || k === "y" ? 0 : 1}
            max={k === "x" || k === "width" ? props.size.width : props.size.height}
            value={editing?.k === k ? editing.text : props.rect[k]}
            onFocus={(e) => setEditing({ k, text: e.target.value })}
            onBlur={() => setEditing(undefined)}
            onChange={(e) => {
              const text = e.target.value;
              const n = Number(text);
              if (text.trim() === "" || !Number.isFinite(n)) {
                setEditing({ k, text });
                return;
              }
              const next = clampRect({ ...props.rect, [k]: n }, props.size);
              // Show the value actually applied when the input had to be clamped.
              setEditing({ k, text: next[k] === n ? text : String(next[k]) });
              props.onChange(next);
            }}
          />
        </label>
      ))}
      {props.children}
    </fieldset>
  );
}
function describe(item: Loaded) {
  return `${item.name} · ${item.width} × ${item.height} · ${formatBytes(item.bytes)}`;
}
function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}
export default function Demo() {
  const [pair, setPair] = useState<Pair>();
  const [region, setRegion] = useState<Box | undefined>(requested);
  const [custom, setCustom] = useState(false);
  const [view, setView] = useState("Split");
  const [split, setSplit] = useState(40);
  const [limit, setLimit] = useState(12);
  const [error, setError] = useState("");
  // Grouping controls: merge distance and the smallest group worth listing.
  const [gap, setGap] = useState(GAP.initial);
  const [minPixels, setMinPixels] = useState(MIN_PIXELS.initial);
  const [activeGroup, setActiveGroup] = useState<number | null>(null);
  const [copyNote, setCopyNote] = useState("");
  const [exporting, setExporting] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [drawing, setDrawing] = useState<Kind | false>(false);
  // Dynamic areas (clocks, carousels) ignored by the comparison. Image pixels.
  const [exclusions, setExclusions] = useState<Box[]>([]);
  const [selected, setSelected] = useState<RegionId | null>(null);
  const output = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Imported before image waiting for its after image.
  const [first, setFirstState] = useState<Loaded>();
  const firstRef = useRef<Loaded | undefined>(undefined);
  const [imported, setImported] = useState<[Loaded, Loaded]>();
  const [busy, setBusyState] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const pairRef = useRef<Pair | undefined>(undefined);
  const width = pair?.[0].width ?? 1100,
    height = pair?.[0].height ?? 650;
  function setFirst(next?: Loaded) {
    firstRef.current = next;
    setFirstState(next);
  }
  function setBusy(next: boolean) {
    busyRef.current = next;
    setBusyState(next);
  }
  // Replace the displayed pair and free the canvases it no longer uses.
  function showPair(next: Pair) {
    const old = pairRef.current;
    pairRef.current = next;
    setPair(next);
    old?.forEach((c) => !next.includes(c) && release(c));
  }
  function discardFirst() {
    release(firstRef.current?.canvas);
    setFirst(undefined);
    setError("");
    setNotice("Before image discarded.");
  }
  function swap() {
    if (!pair || !imported) return;
    showPair([pair[1], pair[0]]);
    setImported([imported[1], imported[0]]);
    setNotice("Before and after swapped.");
  }
  function reset() {
    setExclusions([]);
    setSelected(null);
    if (firstRef.current && !pairRef.current?.includes(firstRef.current.canvas))
      release(firstRef.current.canvas);
    showPair([sample(false), sample(true)]);
    setFirst(undefined);
    setImported(undefined);
    setNotice("");
    setCustom(false);
    setRegion(requested);
    setView("Split");
    setLimit(12);
    setGap(GAP.initial);
    setMinPixels(MIN_PIXELS.initial);
    setActiveGroup(null);
    setCopyNote("");
    setSplit(40);
    setError("");
    setDrawing(false);
  }
  useEffect(() => {
    reset();
  }, []);
  // Files are decoded one at a time in this tab. Nothing is uploaded.
  async function load(files: File[], source: ImportSource) {
    if (busyRef.current) {
      setError("Still reading the previous image. Try again in a moment.");
      return;
    }
    setBusy(true);
    setNotice("");
    const fresh: Loaded[] = [];
    try {
      checkCount(files.length);
      const pending = files.length === 1 ? firstRef.current : undefined;
      const before = pending ?? (await decodeImage(files[0], source));
      if (!pending) fresh.push(before);
      if (files.length === 1 && !pending) {
        setFirst(before);
        setError("");
        setNotice(`Before image ready: ${describe(before)}.`);
        fresh.length = 0;
        return;
      }
      const after = await decodeImage(files[files.length - 1], source);
      fresh.push(after);
      checkPair(before, after);
      fresh.length = 0;
      if (firstRef.current && firstRef.current !== before)
        release(firstRef.current.canvas);
      setFirst(undefined);
      showPair([before.canvas, after.canvas]);
      setImported([before, after]);
      setCustom(true);
      setRegion(undefined);
      setExclusions([]);
      setSelected(null);
      setError("");
      setView("Split");
      setDrawing(false);
      setSplit(50);
      setNotice(`Comparing ${before.name} with ${after.name}.`);
    } catch (e) {
      setError(
        e instanceof ImportError || e instanceof Error
          ? e.message
          : "The images could not be opened."
      );
    } finally {
      fresh.forEach((item) => release(item.canvas));
      setBusy(false);
    }
  }
  async function pasteFromClipboard() {
    if (!navigator.clipboard?.read) {
      setError(
        "This browser does not allow reading images from a button. Press Ctrl+V or ⌘V instead."
      );
      return;
    }
    try {
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t === "image/png" || t === "image/webp");
        if (type)
          files.push(new File([await item.getType(type)], "Pasted image", { type }));
      }
      if (!files.length)
        throw new ImportError(
          "clipboard",
          "The clipboard has no PNG or WebP image. Copy a screenshot first."
        );
      await load(files, "clipboard");
    } catch (e) {
      setError(
        e instanceof ImportError
          ? e.message
          : "Clipboard access was blocked. Press Ctrl+V or ⌘V to paste instead."
      );
    }
  }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) {
        e.preventDefault();
        void load(files, "clipboard");
      } else if (!isEditable(e.target)) {
        setError("The clipboard has no image. Copy a PNG or WebP screenshot, then paste.");
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });
  // Window-level drag handling so a missed drop never makes the browser open the file.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) void load(files, "drop");
      else setError("Nothing to import. Drop PNG or WebP files, not links or text.");
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  });
  const cmp = useComparison(pair, { allowed: region, tolerance: limit, exclusions, gap, minPixels });
  const result = cmp.result;
  const groups = result?.groups ?? [];
  const ready = cmp.status === "done" && !!result && !!cmp.params;
  const stats = { inside: result?.inside ?? 0, outside: result?.outside ?? 0, ignored: result?.ignored ?? 0 };
  const prompt =
    result && cmp.params
      ? correctionPrompt({ ...result, ...cmp.params, exclusions: cmp.params.exclusions })
      : "";
  const overlay = useRef<HTMLCanvasElement | null>(null);
  const [overlayTick, setOverlayTick] = useState(0);
  useEffect(() => {
    if (!pair || !result) return;
    const c = paintOverlay(pair[1], result);
    const previous = overlay.current;
    overlay.current = c;
    if (previous && previous !== c) release(previous);
    setActiveGroup(null);
    setCopyNote("");
    setOverlayTick((t) => t + 1);
  }, [pair, result]);
  useEffect(() => {
    if (!pair || !output.current) return;
    const c = output.current.getContext("2d")!;
    c.clearRect(0, 0, width, height);
    const diff = view === "Diff" && overlay.current?.width === width ? overlay.current : undefined;
    c.drawImage(diff ?? (view === "Before" ? pair[0] : pair[1]), 0, 0);
    if (view === "Split") {
      const x = Math.round((width * split) / 100);
      c.clearRect(0, 0, x, height);
      if (x) c.drawImage(pair[0], 0, 0, x, height, 0, 0, x, height);
    }
    // Regions are drawn by the interactive layer above the canvas. Outside
    // groups are outlined in the Diff view only.
    if (diff) drawGroups(c, groups, unit(width, height), activeGroup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair, view, split, width, height, overlayTick, activeGroup]);
  // The annotated PNG matches the screenshots pixel for pixel, so its
  // coordinates are the ones in the correction prompt.
  async function exportPng() {
    if (!pair || !output.current || !ready || exporting) return;
    setExporting(true);
    const c = document.createElement("canvas");
    try {
      c.width = width;
      c.height = height;
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("no context");
      ctx.drawImage(output.current, 0, 0);
      const u = unit(width, height);
      drawRegions(ctx, cmp.params!.allowed, cmp.params!.exclusions, u);
      drawGroups(ctx, groups, u, activeGroup);
      const blob = await toPng(c);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.download = "onechange-" + view + ".png";
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError("");
      setNotice(
        `Annotated PNG saved, ${width} × ${height} px, with ${groups.length} outside ${groups.length === 1 ? "group" : "groups"} marked.`
      );
    } catch {
      setError(
        "The annotated PNG could not be created. The image may be too large for this browser's memory. Try a smaller screenshot."
      );
    } finally {
      release(c);
      setExporting(false);
    }
  }
  async function copyPrompt() {
    if (!prompt) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("unavailable");
      await navigator.clipboard.writeText(prompt);
      setError("");
      setCopyNote("Prompt copied to the clipboard.");
      setNotice("Prompt copied to the clipboard.");
    } catch {
      // Leave the text selected so the user can copy it by hand.
      const t = promptRef.current;
      t?.focus();
      t?.select();
      setCopyNote("");
      setError("The browser blocked copying. The prompt is selected, so press Ctrl+C or ⌘C to copy it.");
    }
  }
  function pickGroup(id: number) {
    const next = activeGroup === id ? null : id;
    setActiveGroup(next);
    setDrawing(false);
    setView("Diff");
    const g = groups.find((item) => item.id === id);
    setNotice(next && g ? `Group ${g.id} highlighted: x ${g.x}, y ${g.y}, ${g.width} × ${g.height} px.` : "Highlight cleared.");
  }
  const size = { width, height };
  function changeRegion(id: RegionId, r: Box) {
    if (id === "allowed") setRegion(r);
    else setExclusions((list) => list.map((old, i) => (i === id ? r : old)));
  }
  function createRegion(kind: Kind, r: Box): RegionId | null {
    setDrawing(false);
    if (kind === "allowed") {
      setRegion(r);
      setSelected("allowed");
      return "allowed";
    }
    if (exclusions.length >= MAX_EXCLUSIONS) {
      setError(`You can add up to ${MAX_EXCLUSIONS} exclusions. Remove one first.`);
      return null;
    }
    setExclusions([...exclusions, r]);
    setSelected(exclusions.length);
    return exclusions.length;
  }
  function removeRegion(id: RegionId) {
    if (id === "allowed") {
      setRegion(undefined);
      setNotice("Allowed region cleared. Every change now counts as outside.");
    } else {
      setExclusions((list) => list.filter((_, i) => i !== id));
      setNotice(`${regionLabel(id)} removed.`);
    }
    setSelected(null);
    document.getElementById(id === "allowed" ? "draw-allowed" : "add-exclusion")?.focus();
  }
  function toggleDraw(kind: Kind) {
    if (kind === "exclude" && drawing !== "exclude" && exclusions.length >= MAX_EXCLUSIONS) {
      setError(`You can add up to ${MAX_EXCLUSIONS} exclusions. Remove one first.`);
      return;
    }
    setDrawing(drawing === kind ? false : kind);
    setNotice(
      drawing === kind
        ? "Drawing cancelled."
        : `Drag across the image to draw ${kind === "allowed" ? "the allowed region" : "an exclusion"}, or press Enter for a centred box.`
    );
  }
  return (
    <main aria-busy={busy}>
      {dragging && (
        <div className="dropzone" aria-hidden="true">
          <div>
            <Upload size={34} />
            <strong>Drop PNG or WebP screenshots</strong>
            <span>
              {first ? "This becomes the after image" : "Two files, or before first"} ·
              stays on this device
            </span>
          </div>
        </div>
      )}
      <header>
        <h1>
          <ScanLine color="#70eba7" size={29} />
          OneChange
        </h1>
        <span className="privacy">
          <ShieldCheck size={16} /> Local only
        </span>
        <button
          className="import"
          onClick={() => picker.current?.click()}
          disabled={busy}
          aria-describedby="import-help"
        >
          {busy ? <LoaderCircle size={17} className="spin" /> : <ImagePlus size={17} />}
          {busy ? "Reading…" : first ? "Add after" : "Open images"}
        </button>
        <input
          type="file"
          hidden
          multiple
          accept="image/png,image/webp,.png,.webp"
          ref={picker}
          data-testid="picker"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length) void load(files, "picker");
          }}
        />
      </header>
      <div className="toolbar">
        <span className="mono">
          {custom ? "CUSTOM" : "SAMPLE"} <b>/</b>{" "}
          {custom ? "Comparison" : "Altura landing"}
        </span>
        <div className="tabs">
          {["Before", "Split", "After", "Diff"].map((name) => (
            <button
              key={name}
              aria-pressed={view === name}
              onClick={() => {
                setView(name);
                setDrawing(false);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className="reset"
          onClick={reset}
          title="Clear imported images and errors, then show the sample"
        >
          <RotateCcw size={16} />
          Reset
        </button>
      </div>
      <section className="intake" aria-label="Image import">
        <ol className="slots">
          {(["Before", "After"] as const).map((label, i) => {
            const item = i === 0 ? first ?? imported?.[0] : first ? undefined : imported?.[1];
            const waiting = !item && (i === 1 ? !!first : false);
            return (
              <li
                key={label}
                className="slot"
                data-state={item ? "ready" : waiting ? "waiting" : "sample"}
              >
                <span className="slot-label mono">{label}</span>
                <span className="slot-value" title={item ? describe(item) : undefined}>
                  {item
                    ? describe(item)
                    : waiting
                    ? busy
                      ? "Reading…"
                      : "Waiting. Open, drop or paste the after image"
                    : busy && i === 0
                    ? "Reading…"
                    : "Sample image"}
                </span>
              </li>
            );
          })}
        </ol>
        <div className="intake-actions">
          <button className="ghost" onClick={() => void pasteFromClipboard()} disabled={busy}>
            <ClipboardPaste size={16} />
            Paste
          </button>
          {first ? (
            <button className="ghost" onClick={discardFirst} disabled={busy}>
              <X size={16} />
              Discard before
            </button>
          ) : (
            imported && (
              <button className="ghost" onClick={swap} disabled={busy}>
                <ArrowLeftRight size={16} />
                Swap
              </button>
            )
          )}
        </div>
      </section>
      {error && (
        <div className="alert error" role="alert">
          <TriangleAlert size={17} />
          <span>{error}</span>
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {!error && first && (
        <p className="alert">
          Before image ready. Open, drop or paste an after image of the same size.
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      <div className="workspace">
        <section className="stage">
          <div className="stage-inner">
          <div className="frame" style={{ aspectRatio: width + "/" + height }}>
            <canvas
              aria-label="Screenshot comparison"
              width={width}
              height={height}
              ref={output}
            />
            {view === "Split" && !drawing && (
              <>
                <div className="divider" style={{ left: split + "%" }}>
                  <span>
                    <ArrowLeftRight size={18} />
                  </span>
                </div>
                <input
                  aria-label="Before and after split"
                  className="slider"
                  type="range"
                  min={0}
                  max={100}
                  value={split}
                  onChange={(e) => setSplit(+e.target.value)}
                />
              </>
            )}
            <RegionLayer
              size={size}
              allowed={region}
              exclusions={exclusions}
              drawing={drawing}
              selected={selected}
              onSelect={setSelected}
              onChange={changeRegion}
              onCreate={createRegion}
              onRemove={removeRegion}
              onCancelDraw={() => {
                const kind = drawing;
                setDrawing(false);
                setNotice("Drawing cancelled.");
                document.getElementById(kind === "exclude" ? "add-exclusion" : "draw-allowed")?.focus();
              }}
              announce={setNotice}
            />
          </div>
          <div className="caption mono">
            <span>
              {width} × {height} px
            </span>
            {drawing
              ? drawing === "allowed"
                ? "Drag across the intended change · Enter · Esc"
                : "Drag across a dynamic area · Enter · Esc"
              : view === "Split"
              ? "Drag to compare · ← →"
              : view === "Diff"
              ? "Orange = outside changes"
              : view + " image"}
          </div>
          </div>
        </section>
        <aside>
          <h2>Inspection</h2>
          <p>
            {custom
              ? "Mark the part you meant to change."
              : "Only the “Explore trips” button should change color."}
          </p>
          <div className="readout">
            <Check size={17} />
            Inside region<strong>{stats.inside.toLocaleString("en-US")}</strong>
          </div>
          <button
            className="readout warning"
            onClick={() => {
              setDrawing(false);
              setView("Diff");
            }}
          >
            <TriangleAlert size={16} />
            Outside region
            <strong>{stats.outside.toLocaleString("en-US")}</strong>
          </button>
          {exclusions.length > 0 && (
            <div className="readout ignored">
              <EyeOff size={16} />
              Ignored areas
              <strong>{stats.ignored.toLocaleString("en-US")}</strong>
            </div>
          )}
          <small>
            Changed pixels ·{" "}
            {custom
              ? "Inspect the diff for unexpected edits."
              : "Check the navigation position."}
          </small>
          <div
            className="engine"
            data-engine={cmp.engine ?? ""}
            data-status={cmp.status}
            role="status"
          >
            {cmp.status === "running" ? (
              <LoaderCircle size={15} className="spin" />
            ) : (
              <Cpu size={15} />
            )}
            <span>
              {cmp.status === "running"
                ? prefersWorker(width, height) && !cmp.fallback
                  ? "Comparing in a background worker…"
                  : "Comparing…"
                : cmp.status === "error"
                ? "Comparison failed"
                : cmp.engine === "worker"
                ? `Compared in a background worker · ${result?.ms ?? 0} ms`
                : `Compared on the main thread · ${result?.ms ?? 0} ms`}
            </span>
          </div>
          {cmp.fallback && <small className="engine-note">{cmp.fallback}</small>}
          {cmp.status === "error" && (
            <small className="engine-note error-text" role="alert">
              {cmp.error}
            </small>
          )}
          <hr />
          <label>
            Tolerance <output>{limit} / 255</output>
            <input
              aria-label="Tolerance"
              aria-describedby="tolerance-help"
              type="range"
              min={0}
              max={255}
              value={limit}
              onChange={(e) => setLimit(+e.target.value)}
            />
          </label>
          <small id="tolerance-help" className="tight">
            A pixel counts as changed when a channel differs by more than this.
          </small>
          <label>
            Merge distance <output>{gap} px</output>
            <input
              aria-label="Merge distance"
              aria-describedby="gap-help"
              type="range"
              min={GAP.min}
              max={GAP.max}
              value={gap}
              onChange={(e) => setGap(+e.target.value)}
            />
          </label>
          <small id="gap-help" className="tight">
            Changes up to this far apart form one group.
          </small>
          <label>
            Minimum group size <output>{minPixels} px</output>
            <input
              aria-label="Minimum group size"
              aria-describedby="min-help"
              type="range"
              min={MIN_PIXELS.min}
              max={MIN_PIXELS.max}
              value={minPixels}
              onChange={(e) => setMinPixels(+e.target.value)}
            />
          </label>
          <small id="min-help" className="tight">
            Smaller groups are left out of the list, overlay boxes and prompt, but still
            counted.
          </small>
          <section className="groups" aria-labelledby="groups-title">
            <h3 id="groups-title">
              Outside groups
              <span className="count mono" data-testid="group-count">
                {groups.length}
              </span>
            </h3>
            {groups.length ? (
              <ol className="group-list">
                {groups.map((g) => (
                  <li key={g.id}>
                    <button
                      aria-pressed={activeGroup === g.id}
                      onClick={() => pickGroup(g.id)}
                      aria-label={`Group ${g.id}: x ${g.x}, y ${g.y}, ${g.width} by ${g.height} pixels, ${g.pixels} changed pixels`}
                    >
                      <span className="group-id mono">{g.id}</span>
                      <span className="mono">
                        x {g.x}, y {g.y} · {g.width} × {g.height}
                      </span>
                      <span className="group-px mono">{g.pixels.toLocaleString("en-US")} px</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <small className="tight">
                {stats.outside ? "Every group is below the minimum size." : "No changes outside the region."}
              </small>
            )}
            {result && (result.hidden.groups > 0 || result.truncated.groups > 0) && (
              <small className="tight" data-testid="unlisted">
                {result.hidden.groups > 0 &&
                  `${result.hidden.groups.toLocaleString("en-US")} smaller ${result.hidden.groups === 1 ? "group" : "groups"} (${result.hidden.pixels.toLocaleString("en-US")} px) not listed. `}
                {result.truncated.groups > 0 &&
                  `${result.truncated.groups.toLocaleString("en-US")} more ${result.truncated.groups === 1 ? "group" : "groups"} (${result.truncated.pixels.toLocaleString("en-US")} px) beyond the list limit.`}
              </small>
            )}
          </section>
          <hr />
          <div className="region-tools">
            <button
              id="draw-allowed"
              className="outline"
              onClick={() => toggleDraw("allowed")}
              aria-pressed={drawing === "allowed"}
            >
              <Scan size={16} />
              {drawing === "allowed" ? "Cancel drawing" : "Draw allowed region"}
            </button>
            <button
              id="add-exclusion"
              className="outline exclude"
              onClick={() => toggleDraw("exclude")}
              aria-pressed={drawing === "exclude"}
              aria-describedby="exclusion-help"
            >
              <EyeOff size={16} />
              {drawing === "exclude" ? "Cancel drawing" : "Add exclusion"}
            </button>
          </div>
          <small id="exclusion-help">
            Exclusions hide dynamic areas, such as clocks or rotating banners, from the
            comparison. {exclusions.length}/{MAX_EXCLUSIONS} used.
          </small>
          <small id="region-keys">
            Drag a box to move it or its handles to resize. Keys: arrows move, Shift
            ×10, Alt or Option resizes, Delete removes.
          </small>
          <details>
            <summary>Region coordinates</summary>
            <RectFields
              legend="Allowed region"
              rect={region ?? { x: 0, y: 0, width, height }}
              size={size}
              onChange={(r) => setRegion(r)}
            >
              {region ? (
                <button className="ghost" onClick={() => removeRegion("allowed")}>
                  Clear selection
                </button>
              ) : (
                <span className="coords-note">Not set. Every change counts as outside.</span>
              )}
            </RectFields>
            {exclusions.map((r, i) => (
              <RectFields
                key={i}
                legend={regionLabel(i)}
                rect={r}
                size={size}
                onChange={(next) => changeRegion(i, next)}
              >
                <button
                  className="ghost"
                  aria-label={`Remove ${regionLabel(i).toLowerCase()}`}
                  onClick={() => removeRegion(i)}
                >
                  <Trash2 size={15} />
                  Remove
                </button>
              </RectFields>
            ))}
          </details>
          <hr />
          <h3 className="export-title">Export</h3>
          <button
            className="primary"
            onClick={() => void exportPng()}
            disabled={!ready || exporting}
            aria-describedby="export-help"
          >
            {exporting ? <LoaderCircle size={17} className="spin" /> : <Download size={17} />}
            Export annotated {view.toLowerCase()} PNG
          </button>
          <small id="export-help" className="tight">
            Same size as the screenshots, so the coordinates match the prompt. Green is the
            allowed region, orange boxes are outside groups.
          </small>
          <label className="prompt-label" htmlFor="prompt">
            Correction prompt
          </label>
          <textarea
            id="prompt"
            ref={promptRef}
            className="prompt mono"
            readOnly
            rows={9}
            spellCheck={false}
            value={prompt}
            aria-describedby="prompt-help"
          />
          <small id="prompt-help" className="tight">
            Measured coordinates only. It lists up to {PROMPT_GROUPS} groups and makes no
            guess about what caused a change.
          </small>
          <button className="outline copy" onClick={() => void copyPrompt()} disabled={!ready || !prompt}>
            {copyNote ? <Check size={16} /> : <Copy size={16} />}
            {copyNote ? "Copied" : "Copy prompt"}
          </button>
        </aside>
      </div>
      <footer>
        <span id="import-help">
          Drop, paste or open two PNG or WebP screenshots, before first. Images are
          read in this tab and never uploaded.
        </span>
        <span>
          {formatBytes(LIMITS.maxBytes)} per file · {LIMITS.maxPixels / 1e6} MP ·{" "}
          {LIMITS.maxSide} px per side max
        </span>
      </footer>
    </main>
  );
}
