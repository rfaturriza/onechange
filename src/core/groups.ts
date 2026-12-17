// Group changed pixels into boxes. Pure functions, no DOM.
//
// The mask is split into square cells `gap` pixels wide. Cells that contain a
// change are joined with their 8 neighbours, and each joined set becomes one
// group whose box is measured from the actual pixels, not the cells. As a
// result, two changed pixels at most `gap` px apart (on both axes) always share
// a group, and pixels 2 × `gap` px or more apart are never joined directly.
// Memory stays bounded because labels are stored per cell, not per pixel.

export type Group = {
  /** 1-based, in output order: most changed pixels first. */
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Changed pixels inside this group. */
  pixels: number;
};
export type GroupOptions = { gap?: number; minPixels?: number; maxGroups?: number };
export type Grouping = {
  groups: Group[];
  /** Groups smaller than minPixels. Not listed, but counted here. */
  hidden: { groups: number; pixels: number };
  /** Groups beyond maxGroups. Not listed, but counted here. */
  truncated: { groups: number; pixels: number };
};

export const GAP = { min: 2, max: 64, initial: 16 };
export const MIN_PIXELS = { min: 1, max: 500, initial: 1 };
export const MAX_GROUPS = 200;

function find(parent: Int32Array, i: number) {
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]];
    i = parent[i];
  }
  return i;
}
function union(parent: Int32Array, a: number, b: number) {
  const ra = find(parent, a),
    rb = find(parent, b);
  if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
}

export function groupChanges(
  mask: Uint8Array,
  width: number,
  height: number,
  options: GroupOptions = {}
): Grouping {
  const gap = options.gap ?? GAP.initial;
  const minPixels = options.minPixels ?? MIN_PIXELS.initial;
  const maxGroups = options.maxGroups ?? MAX_GROUPS;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    !(mask instanceof Uint8Array) ||
    mask.length !== width * height
  )
    throw new RangeError("Expected a mask matching the image size");
  if (!Number.isInteger(gap) || gap < 1) throw new RangeError("Invalid merge distance");
  if (!Number.isInteger(minPixels) || minPixels < 1) throw new RangeError("Invalid minimum group size");
  if (!Number.isInteger(maxGroups) || maxGroups < 0) throw new RangeError("Invalid group limit");

  const cw = Math.ceil(width / gap),
    ch = Math.ceil(height / gap);
  const cells = cw * ch;
  const occupied = new Uint8Array(cells);
  for (let y = 0; y < height; y++) {
    const row = y * width,
      crow = Math.floor(y / gap) * cw;
    for (let x = 0; x < width; x++) if (mask[row + x]) occupied[crow + Math.floor(x / gap)] = 1;
  }
  // Union-find over occupied cells. Only look back (W, NW, N, NE) so each
  // neighbour pair is visited once.
  const parent = new Int32Array(cells);
  for (let i = 0; i < cells; i++) parent[i] = i;
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      const i = cy * cw + cx;
      if (!occupied[i]) continue;
      if (cx > 0 && occupied[i - 1]) union(parent, i, i - 1);
      if (cy > 0) {
        const up = i - cw;
        if (occupied[up]) union(parent, i, up);
        if (cx > 0 && occupied[up - 1]) union(parent, i, up - 1);
        if (cx < cw - 1 && occupied[up + 1]) union(parent, i, up + 1);
      }
    }
  // Compact labels for roots, then measure exact boxes from pixels.
  const label = new Int32Array(cells).fill(-1);
  let count = 0;
  for (let i = 0; i < cells; i++) if (occupied[i] && find(parent, i) === i) label[i] = count++;
  const minX = new Int32Array(count).fill(width),
    minY = new Int32Array(count).fill(height),
    maxX = new Int32Array(count).fill(-1),
    maxY = new Int32Array(count).fill(-1),
    total = new Float64Array(count);
  for (let y = 0; y < height; y++) {
    const row = y * width,
      crow = Math.floor(y / gap) * cw;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      const g = label[find(parent, crow + Math.floor(x / gap))];
      if (x < minX[g]) minX[g] = x;
      if (x > maxX[g]) maxX[g] = x;
      if (y < minY[g]) minY[g] = y;
      if (y > maxY[g]) maxY[g] = y;
      total[g]++;
    }
  }
  const hidden = { groups: 0, pixels: 0 },
    truncated = { groups: 0, pixels: 0 };
  let all: Omit<Group, "id">[] = [];
  for (let g = 0; g < count; g++) {
    if (total[g] < minPixels) {
      hidden.groups++;
      hidden.pixels += total[g];
      continue;
    }
    all.push({
      x: minX[g],
      y: minY[g],
      width: maxX[g] - minX[g] + 1,
      height: maxY[g] - minY[g] + 1,
      pixels: total[g],
    });
  }
  all.sort((a, b) => b.pixels - a.pixels || a.y - b.y || a.x - b.x);
  if (all.length > maxGroups) {
    for (const g of all.slice(maxGroups)) {
      truncated.groups++;
      truncated.pixels += g.pixels;
    }
    all = all.slice(0, maxGroups);
  }
  return { groups: all.map((g, i) => ({ id: i + 1, ...g })), hidden, truncated };
}
