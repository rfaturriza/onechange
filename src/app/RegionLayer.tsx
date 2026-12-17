"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  HANDLES,
  defaultRect,
  describeRect,
  fromPoints,
  keyEdit,
  moveRect,
  resizeRect,
  sameRect,
  toImagePoint,
  toPercentBox,
  type Handle,
  type Point,
  type Rect,
  type Size,
} from "../core/regions";

export type Kind = "allowed" | "exclude";
/** "allowed" or the index of an exclusion. */
export type RegionId = "allowed" | number;

type Drag = {
  pointerId: number;
  id: RegionId | "new";
  mode: "move" | "draw" | Handle;
  start: Point;
  origin?: Rect;
  element: Element;
};

export const regionLabel = (id: RegionId) =>
  id === "allowed" ? "Allowed region" : `Exclusion ${id + 1}`;
const domId = (id: RegionId) => (id === "allowed" ? "region-allowed" : `region-ex-${id}`);

type Props = {
  size: Size;
  allowed?: Rect;
  exclusions: Rect[];
  drawing: Kind | false;
  selected: RegionId | null;
  onSelect(id: RegionId | null): void;
  onChange(id: RegionId, rect: Rect): void;
  onCreate(kind: Kind, rect: Rect): RegionId | null;
  onRemove(id: RegionId): void;
  onCancelDraw(): void;
  announce(message: string): void;
};

/**
 * Interactive layer above the screenshot. Rectangles live in image pixels; the
 * layer only converts pointer positions using its current CSS box, so the
 * stored values are identical at every window size and pixel density.
 */
export default function RegionLayer(p: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [live, setLive] = useState<{ id: RegionId | "new"; rect: Rect }>();
  const focusNext = useRef<RegionId | null>(null);

  // Keyboard users land on the drawing surface when a draw mode starts.
  useEffect(() => {
    if (p.drawing) layer.current?.focus({ preventScroll: true });
    else cancelDrag();
  }, [p.drawing]);

  // Focus a region created or re-indexed in the previous render.
  useLayoutEffect(() => {
    if (focusNext.current === null) return;
    const el = document.getElementById(domId(focusNext.current));
    focusNext.current = null;
    el?.focus({ preventScroll: true });
  });

  function point(e: React.PointerEvent): Point | undefined {
    const el = layer.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0)) return;
    return toImagePoint(e.clientX, e.clientY, b, p.size);
  }

  function rectOf(id: RegionId) {
    return id === "allowed" ? p.allowed : p.exclusions[id];
  }

  function cancelDrag() {
    const d = drag.current;
    drag.current = null;
    setLive(undefined);
    if (d && d.element.hasPointerCapture?.(d.pointerId)) {
      try {
        d.element.releasePointerCapture(d.pointerId);
      } catch {}
    }
  }

  function begin(e: React.PointerEvent, d: Omit<Drag, "pointerId" | "start" | "element">) {
    // Primary button or first finger only; a second finger never hijacks a drag.
    if (drag.current || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    const start = point(e);
    if (!start) return;
    e.preventDefault();
    const element = e.currentTarget;
    try {
      element.setPointerCapture(e.pointerId);
    } catch {}
    drag.current = { ...d, pointerId: e.pointerId, start, element };
    if (d.origin) setLive({ id: d.id, rect: d.origin });
  }

  function current(e: React.PointerEvent): Rect | undefined {
    const d = drag.current;
    const at = d && point(e);
    if (!d || !at) return;
    const dx = at[0] - d.start[0],
      dy = at[1] - d.start[1];
    if (d.mode === "draw") return fromPoints(d.start, at, p.size);
    if (!d.origin) return;
    return d.mode === "move" ? moveRect(d.origin, dx, dy, p.size) : resizeRect(d.origin, d.mode, dx, dy, p.size);
  }

  function onMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const r = current(e);
    setLive(r ? { id: d.id, rect: r } : undefined);
  }

  function onUp(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const r = current(e);
    cancelDrag();
    if (d.id === "new") {
      if (!r) {
        p.announce("Drag to draw a box. A tap or a straight line does not create one.");
        return;
      }
      const kind = p.drawing || "allowed";
      const id = p.onCreate(kind, r);
      if (id !== null) {
        focusNext.current = id;
        p.announce(`${regionLabel(id)} set to ${describeRect(r)}.`);
      }
      return;
    }
    if (r && !sameRect(r, d.origin)) {
      p.onChange(d.id, r);
      p.announce(`${regionLabel(d.id)} ${d.mode === "move" ? "moved" : "resized"} to ${describeRect(r)}.`);
    }
  }

  function onCancel(e: React.PointerEvent) {
    if (drag.current && e.pointerId === drag.current.pointerId) {
      cancelDrag();
      p.announce("Edit cancelled.");
    }
  }

  function onLayerKey(e: React.KeyboardEvent) {
    if (!p.drawing || e.target !== layer.current) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const r = defaultRect(p.size);
      const id = p.onCreate(p.drawing, r);
      if (id !== null) {
        focusNext.current = id;
        p.announce(`${regionLabel(id)} placed at ${describeRect(r)}. Use the arrow keys to adjust it.`);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelDrag();
      p.onCancelDraw();
    }
  }

  function onRegionKey(e: React.KeyboardEvent, id: RegionId) {
    if (e.key === "Escape" && drag.current) {
      e.preventDefault();
      cancelDrag();
      p.announce("Edit cancelled.");
      return;
    }
    const r = rectOf(id);
    if (!r) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      p.onRemove(id);
      return;
    }
    const next = keyEdit(r, e, p.size);
    if (!next) return;
    e.preventDefault();
    if (!sameRect(next, r)) {
      p.onChange(id, next);
      p.announce(`${regionLabel(id)}: ${describeRect(next)}.`);
    } else p.announce(`${regionLabel(id)} is at the edge: ${describeRect(r)}.`);
  }

  const items: [RegionId, Rect][] = [
    ...p.exclusions.map((r, i) => [i, r] as [RegionId, Rect]),
    ...(p.allowed ? [["allowed", p.allowed] as [RegionId, Rect]] : []),
  ];

  const box = (r: Rect) => {
    const b = toPercentBox(r, p.size);
    return { left: b.left + "%", top: b.top + "%", width: b.width + "%", height: b.height + "%" };
  };

  return (
    <div
      ref={layer}
      className="regions"
      data-drawing={p.drawing || undefined}
      tabIndex={p.drawing ? 0 : -1}
      role={p.drawing ? "application" : undefined}
      aria-label={
        p.drawing
          ? `Drawing surface for ${p.drawing === "allowed" ? "the allowed region" : "an exclusion"}. Drag to draw. Press Enter to place a centred box, Escape to cancel.`
          : undefined
      }
      aria-hidden={!p.drawing && !items.length ? true : undefined}
      onPointerDown={(e) => {
        if (p.drawing && e.target === layer.current) begin(e, { id: "new", mode: "draw" });
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onCancel}
      onLostPointerCapture={(e) => {
        // Capture lost without pointerup (element removed, browser gesture): drop the edit.
        if (drag.current && e.pointerId === drag.current.pointerId && e.target === drag.current.element) cancelDrag();
      }}
      onKeyDown={onLayerKey}
    >
      {items.map(([id, stored]) => {
        const kind: Kind = id === "allowed" ? "allowed" : "exclude";
        const r = live && live.id === id ? live.rect : stored;
        const selected = p.selected === id;
        return (
          <div
            key={domId(id)}
            id={domId(id)}
            className={"region " + kind}
            data-selected={selected || undefined}
            data-low={r.y / p.size.height < 0.08 || undefined}
            style={box(r)}
            tabIndex={p.drawing ? -1 : 0}
            role="button"
            aria-roledescription="editable region"
            aria-label={`${regionLabel(id)}, ${describeRect(r)}`}
            aria-describedby="region-keys"
            onFocus={() => p.onSelect(id)}
            onKeyDown={(e) => onRegionKey(e, id)}
            onPointerDown={(e) => {
              if (p.drawing) return;
              (e.currentTarget as HTMLElement).focus({ preventScroll: true });
              p.onSelect(id);
              begin(e, { id, mode: "move", origin: stored });
            }}
          >
            <span className="region-tag mono" aria-hidden="true">
              {id === "allowed" ? "Allowed" : `Ignore ${id + 1}`}
            </span>
            {selected &&
              !p.drawing &&
              HANDLES.map((h) => (
                <span
                  key={h}
                  className="handle"
                  data-h={h}
                  aria-hidden="true"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    begin(e, { id, mode: h, origin: stored });
                  }}
                />
              ))}
          </div>
        );
      })}
      {live?.id === "new" && <div className={"region draft " + (p.drawing || "allowed")} style={box(live.rect)} aria-hidden="true" />}
    </div>
  );
}
