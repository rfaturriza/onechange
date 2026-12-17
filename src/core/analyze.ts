// One comparison pass: pixel diff, then grouping of the outside changes only.
// Shared by the main thread and the worker, so both give identical results.
import { compare } from "./compare.ts";
import { groupChanges, type Grouping } from "./groups.ts";

export type Rect = { x: number; y: number; width: number; height: number };
export type Frame = { width: number; height: number; data: Uint8ClampedArray };
export type Params = {
  allowed?: Rect;
  tolerance: number;
  exclusions: readonly Rect[];
  gap: number;
  minPixels: number;
};
export type Analysis = Grouping & {
  width: number;
  height: number;
  inside: number;
  outside: number;
  ignored: number;
  /** 1 = changed outside the allowed region and not excluded. */
  mask: Uint8Array;
  ms: number;
};

/** Comparisons with at least this many pixels run in a Web Worker. */
export const WORKER_MIN_PIXELS = 1_000_000;
export function prefersWorker(width: number, height: number) {
  return width * height >= WORKER_MIN_PIXELS;
}

export function analyze(before: Frame, after: Frame, p: Params, now = () => performance.now()): Analysis {
  const start = now();
  const { inside, outside, ignored, mask } = compare(before, after, p.allowed, p.tolerance, p.exclusions);
  const grouping = groupChanges(mask, before.width, before.height, { gap: p.gap, minPixels: p.minPixels });
  return {
    width: before.width,
    height: before.height,
    inside,
    outside,
    ignored,
    mask,
    ...grouping,
    ms: Math.max(0, Math.round(now() - start)),
  };
}

// Worker protocol. Frames are sent once per image pair (buffers transferred, not
// copied); later requests carry only parameters. The handler never throws: any
// problem becomes an error response for the caller to show.
export type WorkerRequest =
  | { type: "frames"; pairId: number; width: number; height: number; before: ArrayBuffer; after: ArrayBuffer }
  | { type: "compare"; pairId: number; requestId: number; params: Params };
export type WorkerResponse =
  | { type: "result"; pairId: number; requestId: number; result: Analysis }
  | { type: "error"; pairId: number; requestId: number; message: string };
export type Reply = { response: WorkerResponse; transfer: ArrayBuffer[] };

export function createHandler(now?: () => number) {
  let frames: { pairId: number; before: Frame; after: Frame } | undefined;
  let frameError: { pairId: number; message: string } | undefined;
  return function handle(msg: WorkerRequest): Reply | undefined {
    if (msg?.type === "frames") {
      frames = undefined;
      frameError = undefined;
      try {
        if (!(msg.before instanceof ArrayBuffer) || !(msg.after instanceof ArrayBuffer))
          throw new RangeError("Expected two image buffers");
        const size = { width: msg.width, height: msg.height };
        const before = { ...size, data: new Uint8ClampedArray(msg.before) };
        const after = { ...size, data: new Uint8ClampedArray(msg.after) };
        const n = msg.width * msg.height * 4;
        if (!Number.isSafeInteger(n) || n <= 0 || before.data.length !== n || after.data.length !== n)
          throw new RangeError("Expected two matching RGBA frames");
        frames = { pairId: msg.pairId, before, after };
      } catch (e) {
        frameError = { pairId: msg.pairId, message: e instanceof Error ? e.message : String(e) };
      }
      return undefined;
    }
    if (msg?.type !== "compare")
      return { response: { type: "error", pairId: -1, requestId: -1, message: "Unknown worker message" }, transfer: [] };
    const fail = (message: string): Reply => ({
      response: { type: "error", pairId: msg.pairId, requestId: msg.requestId, message },
      transfer: [],
    });
    if (frameError?.pairId === msg.pairId) return fail(frameError.message);
    if (!frames || frames.pairId !== msg.pairId) return fail("The worker has no images for this comparison");
    try {
      const result = analyze(frames.before, frames.after, msg.params, now);
      return {
        response: { type: "result", pairId: msg.pairId, requestId: msg.requestId, result },
        transfer: [result.mask.buffer as ArrayBuffer],
      };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  };
}
