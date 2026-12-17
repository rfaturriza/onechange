// Canvas drawing for the outside-change overlay and annotated exports.
// Everything is drawn in image pixels, so an exported PNG has the same size and
// coordinates as the screenshots and the correction prompt.
import type { Analysis, Rect } from "../core/analyze";
import type { Group } from "../core/groups";

export const COLORS = {
  outside: [255, 108, 68] as const,
  outline: "#ff7954",
  active: "#fde047",
  allowed: "#13b869",
  exclusion: "#94a3b8",
  label: "#0b0f16",
};

/** Line and label scale for an image, so marks stay visible on large shots. */
export function unit(width: number, height: number) {
  return Math.max(1, Math.round(Math.max(width, height) / 1100));
}

/**
 * Dimmed after image with only outside changes painted. Changes inside the
 * allowed region and in exclusions are never in the mask, so never painted.
 */
export function paintOverlay(after: HTMLCanvasElement, result: Analysis) {
  const { width, height, mask } = result;
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(after, 0, 0);
  ctx.fillStyle = "rgba(14,19,27,.63)";
  ctx.fillRect(0, 0, width, height);
  const img = ctx.getImageData(0, 0, width, height);
  const d = img.data;
  const [r, g, b] = COLORS.outside;
  for (let p = 0; p < mask.length; p++)
    if (mask[p]) {
      const i = p * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Numbered boxes drawn just outside each group, so no changed pixel is covered. */
export function drawGroups(ctx: CanvasRenderingContext2D, groups: readonly Group[], u: number, active?: number | null) {
  const lw = 2 * u;
  const font = 12 * u;
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = `600 ${font}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  ctx.textBaseline = "middle";
  // Draw the active group last so it sits on top.
  const ordered = active ? [...groups.filter((g) => g.id !== active), ...groups.filter((g) => g.id === active)] : groups;
  for (const g of ordered) {
    const on = g.id === active;
    const line = on ? lw * 2 : lw;
    const pad = line;
    ctx.lineWidth = line;
    ctx.strokeStyle = on ? COLORS.active : COLORS.outline;
    ctx.strokeRect(g.x - pad, g.y - pad, g.width + pad * 2, g.height + pad * 2);
    const text = String(g.id);
    const tw = Math.ceil(ctx.measureText(text).width) + 8 * u;
    const th = font + 6 * u;
    const left = Math.max(0, Math.min(ctx.canvas.width - tw, g.x - pad - line / 2));
    const above = g.y - pad - line / 2 - th;
    const top = above >= 0 ? above : Math.min(ctx.canvas.height - th, g.y + g.height + pad + line / 2);
    ctx.fillStyle = on ? COLORS.active : COLORS.outline;
    ctx.fillRect(left, top, tw, th);
    ctx.fillStyle = COLORS.label;
    ctx.fillText(text, left + 4 * u, top + th / 2);
  }
  ctx.restore();
}

export function drawRegions(ctx: CanvasRenderingContext2D, allowed: Rect | undefined, exclusions: readonly Rect[], u: number) {
  ctx.save();
  ctx.lineWidth = 3 * u;
  ctx.setLineDash([10 * u, 6 * u]);
  for (const r of exclusions) {
    ctx.fillStyle = "rgba(148,163,184,.28)";
    ctx.fillRect(r.x, r.y, r.width, r.height);
    ctx.strokeStyle = COLORS.exclusion;
    ctx.strokeRect(r.x, r.y, r.width, r.height);
  }
  ctx.setLineDash([]);
  if (allowed) {
    ctx.strokeStyle = COLORS.allowed;
    ctx.lineWidth = 4 * u;
    ctx.strokeRect(allowed.x, allowed.y, allowed.width, allowed.height);
  }
  ctx.restore();
}

/** PNG as a Blob, or an error the UI can show. */
export function toPng(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      c.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("empty"))), "image/png");
    } catch (e) {
      reject(e);
    }
  });
}
