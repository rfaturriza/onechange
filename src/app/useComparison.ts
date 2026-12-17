"use client";
// Runs comparisons for the current image pair. Small pairs are compared on the
// main thread right away. Pairs of WORKER_MIN_PIXELS or more go to a Web Worker
// so sliders and region editing stay responsive. Only the latest request is
// applied: while the worker is busy, newer requests replace each other and just
// the last one is sent next. If the worker cannot start or crashes, the same
// comparison runs on the main thread and the reason is reported.
import { useEffect, useRef, useState } from "react";
import {
  analyze,
  prefersWorker,
  type Analysis,
  type Frame,
  type Params,
  type WorkerResponse,
} from "../core/analyze";

export type Engine = "main" | "worker";
export type Comparison = {
  status: "running" | "done" | "error";
  result?: Analysis;
  /** Parameters that produced `result`. */
  params?: Params;
  engine?: Engine;
  error?: string;
  /** Why a larger comparison did not use the worker. */
  fallback?: string;
};
type Pair = readonly [HTMLCanvasElement, HTMLCanvasElement];
type State = Comparison & { pairId: number };

function read(c: HTMLCanvasElement): Frame {
  return c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
}
function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

export function useComparison(pair: Pair | undefined, params: Params): Comparison {
  const [state, setState] = useState<State>({ status: "running", pairId: 0 });
  const ctl = useRef({
    pairId: 0,
    pair: undefined as Pair | undefined,
    frames: undefined as { before: Frame; after: Frame } | undefined,
    worker: undefined as Worker | undefined,
    workerBroken: "" as string,
    workerPair: 0,
    busy: false,
    latest: 0,
    queued: undefined as { requestId: number; params: Params } | undefined,
    timer: 0 as ReturnType<typeof setTimeout> | 0,
    latestParams: undefined as Params | undefined,
  });

  // Main-thread run. Reads frames lazily so a worker fallback can recover
  // pixels the worker took ownership of.
  function runMain(pairId: number, p: Params, fallback?: string) {
    const c = ctl.current;
    if (!c.pair) return;
    try {
      c.frames ??= { before: read(c.pair[0]), after: read(c.pair[1]) };
      const result = analyze(c.frames.before, c.frames.after, p);
      setState({ status: "done", result, params: p, engine: "main", fallback, pairId });
    } catch (e) {
      setState((s) => ({ ...s, status: "error", error: message(e), pairId }));
    }
  }

  function failWorker(reason: string) {
    const c = ctl.current;
    c.worker?.terminate();
    c.worker = undefined;
    c.workerPair = 0;
    c.workerBroken = reason;
    c.busy = false;
    c.queued = undefined;
    const pairId = c.pairId;
    const p = latestParams.current;
    setState((s) => ({ ...s, status: "running", pairId }));
    clearTimeout(c.timer);
    c.timer = setTimeout(() => runMain(pairId, p, reason), 0);
  }

  function ensureWorker(): Worker | undefined {
    const c = ctl.current;
    if (c.worker || c.workerBroken) return c.worker;
    try {
      if (typeof Worker !== "function") throw new Error("Web Workers are not available");
      const w = new Worker(new URL("./compare.worker.ts", import.meta.url));
      w.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const r = e.data;
        c.busy = false;
        if (c.queued) {
          const next = c.queued;
          c.queued = undefined;
          send(next.requestId, next.params);
        }
        if (r.pairId !== c.pairId || r.requestId !== c.latest) return; // stale
        if (r.type === "result")
          setState({ status: "done", result: r.result, params: c.latestParams, engine: "worker", pairId: r.pairId });
        else setState((s) => ({ ...s, status: "error", error: r.message, engine: "worker", pairId: r.pairId }));
      };
      w.onerror = (e) => {
        e.preventDefault();
        failWorker("The background worker stopped, so this comparison ran on the main thread.");
      };
      w.onmessageerror = () =>
        failWorker("The background worker could not read the images, so this comparison ran on the main thread.");
      c.worker = w;
      c.workerPair = 0;
    } catch {
      c.workerBroken = "This browser could not start a background worker, so this comparison ran on the main thread.";
    }
    return c.worker;
  }

  function send(requestId: number, p: Params) {
    const c = ctl.current;
    const w = ensureWorker();
    if (!w || !c.pair) return failWorker(c.workerBroken);
    if (c.workerPair !== c.pairId) {
      // Hand the pixels to the worker without copying.
      const before = read(c.pair[0]),
        after = read(c.pair[1]);
      const b = before.data.buffer as ArrayBuffer,
        a = after.data.buffer as ArrayBuffer;
      w.postMessage(
        { type: "frames", pairId: c.pairId, width: before.width, height: before.height, before: b, after: a },
        [b, a]
      );
      c.workerPair = c.pairId;
    }
    c.busy = true;
    w.postMessage({ type: "compare", pairId: c.pairId, requestId, params: p });
  }

  const latestParams = useRef(params);
  latestParams.current = params;

  // New pair: forget cached frames and give it a fresh id.
  if (pair !== ctl.current.pair) {
    const c = ctl.current;
    c.pair = pair;
    c.pairId++;
    c.frames = undefined;
    c.queued = undefined;
  }
  const pairId = ctl.current.pairId;
  const key = JSON.stringify(params);

  useEffect(() => {
    const c = ctl.current;
    if (!pair) return;
    const requestId = ++c.latest;
    c.latestParams = params;
    clearTimeout(c.timer);
    const big = prefersWorker(pair[0].width, pair[0].height);
    if (!big) {
      runMain(pairId, params);
      return;
    }
    setState((s) => ({ ...s, status: "running", error: undefined, pairId }));
    if (c.workerBroken || !ensureWorker()) {
      const reason = c.workerBroken;
      c.timer = setTimeout(() => runMain(pairId, params, reason), 0);
      return;
    }
    if (c.busy) c.queued = { requestId, params };
    else send(requestId, params);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair, key]);

  useEffect(
    () => () => {
      const c = ctl.current;
      clearTimeout(c.timer);
      c.worker?.terminate();
      c.worker = undefined;
      c.workerPair = 0;
      c.busy = false;
      c.queued = undefined;
    },
    []
  );

  if (state.pairId !== pairId) return { status: pair ? "running" : "done" };
  return state;
}
