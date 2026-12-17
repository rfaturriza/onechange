// Region geometry for the editor. Pure functions, no DOM.
// Every rectangle is stored in actual image pixels (integers). CSS sizes are
// only used to translate pointer positions, so a box never drifts when the
// stage is resized, zoomed or shown on a high-density screen.

export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };
export type Point = [number, number];
/** CSS box of the element the image is drawn into (e.g. getBoundingClientRect()). */
export type Bounds = { left: number; top: number; width: number; height: number };
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export type RegionKey = {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
};

export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
export const MAX_EXCLUSIONS = 12;
export const STEP = 1;
export const BIG_STEP = 10;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function checkSize(size: Size) {
  if (
    !Number.isSafeInteger(size.width) ||
    !Number.isSafeInteger(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  )
    throw new RangeError("Invalid image size");
}

/**
 * Map a pointer position in CSS pixels to an image pixel edge in [0, size].
 * Works for any CSS scale, so the same relative position always gives the same
 * image coordinate regardless of the current layout width.
 */
export function toImagePoint(
  clientX: number,
  clientY: number,
  bounds: Bounds,
  size: Size
): Point {
  checkSize(size);
  if (!(bounds.width > 0 && bounds.height > 0)) throw new RangeError("Stage has no size");
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new RangeError("Invalid pointer");
  const x = ((clientX - bounds.left) * size.width) / bounds.width;
  const y = ((clientY - bounds.top) * size.height) / bounds.height;
  return [clamp(Math.round(x), 0, size.width), clamp(Math.round(y), 0, size.height)];
}

/** Percent placement for an overlay element. Pure ratio, so it scales with the stage. */
export function toPercentBox(r: Rect, size: Size) {
  return {
    left: (r.x / size.width) * 100,
    top: (r.y / size.height) * 100,
    width: (r.width / size.width) * 100,
    height: (r.height / size.height) * 100,
  };
}

/** Round, clamp into the image and keep at least 1 × 1 px. Returns a new rect. */
export function clampRect(r: Rect, size: Size): Rect {
  checkSize(size);
  const num = (v: number, fallback: number) => (Number.isFinite(v) ? Math.round(v) : fallback);
  const x = clamp(num(r.x, 0), 0, size.width - 1);
  const y = clamp(num(r.y, 0), 0, size.height - 1);
  return {
    x,
    y,
    width: clamp(num(r.width, 1), 1, size.width - x),
    height: clamp(num(r.height, 1), 1, size.height - y),
  };
}

/** Box spanned by two image points. Returns undefined when it has no area. */
export function fromPoints(a: Point, b: Point, size: Size): Rect | undefined {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  const width = Math.abs(a[0] - b[0]);
  const height = Math.abs(a[1] - b[1]);
  if (width < 1 || height < 1) return undefined;
  return clampRect({ x, y, width, height }, size);
}

/** Move without changing size. The box stops at the image edge. */
export function moveRect(r: Rect, dx: number, dy: number, size: Size): Rect {
  const c = clampRect(r, size);
  return {
    ...c,
    x: clamp(c.x + Math.round(dx), 0, size.width - c.width),
    y: clamp(c.y + Math.round(dy), 0, size.height - c.height),
  };
}

/**
 * Drag one edge or corner. Dragging past the opposite edge flips the box, as in
 * most drawing tools, and the result always keeps at least 1 × 1 px.
 */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, size: Size): Rect {
  const c = clampRect(r, size);
  let left = c.x,
    top = c.y,
    right = c.x + c.width,
    bottom = c.y + c.height;
  if (handle.includes("w")) left = clamp(left + Math.round(dx), 0, size.width);
  if (handle.includes("e")) right = clamp(right + Math.round(dx), 0, size.width);
  if (handle.includes("n")) top = clamp(top + Math.round(dy), 0, size.height);
  if (handle.includes("s")) bottom = clamp(bottom + Math.round(dy), 0, size.height);
  const x = Math.min(left, right),
    y = Math.min(top, bottom);
  const width = Math.max(1, Math.abs(right - left)),
    height = Math.max(1, Math.abs(bottom - top));
  return clampRect({ x: Math.min(x, size.width - 1), y: Math.min(y, size.height - 1), width, height }, size);
}

/**
 * Keyboard editing. Arrows move by 1 px, Shift makes it 10 px. Holding Alt
 * (Option) resizes from the bottom-right corner instead. Returns undefined for
 * keys the editor does not handle so the browser keeps its default behaviour.
 */
export function keyEdit(r: Rect, e: RegionKey, size: Size): Rect | undefined {
  if (e.ctrlKey || e.metaKey) return undefined;
  const dir: Record<string, Point> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const d = dir[e.key];
  if (!d) return undefined;
  const step = e.shiftKey ? BIG_STEP : STEP;
  const [dx, dy] = [d[0] * step, d[1] * step];
  if (!e.altKey) return moveRect(r, dx, dy, size);
  const c = clampRect(r, size);
  return clampRect({ ...c, width: c.width + dx, height: c.height + dy }, size);
}

/** Default box for keyboard placement: centred, a quarter of each side. */
export function defaultRect(size: Size): Rect {
  checkSize(size);
  const width = Math.max(1, Math.round(size.width / 4));
  const height = Math.max(1, Math.round(size.height / 4));
  return clampRect(
    { x: Math.round((size.width - width) / 2), y: Math.round((size.height - height) / 2), width, height },
    size
  );
}

export function sameRect(a?: Rect, b?: Rect) {
  return (
    a === b ||
    (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)
  );
}

export function describeRect(r: Rect) {
  return `x ${r.x}, y ${r.y}, ${r.width} × ${r.height} px`;
}
