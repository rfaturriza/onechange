// Correction prompt built from measurements only. It states where pixels
// changed and how many; it never names an element or guesses a cause, because
// pixels cannot tell us either.
import type { Rect } from "./analyze.ts";
import type { Group } from "./groups.ts";

export type PromptInput = {
  width: number;
  height: number;
  allowed?: Rect;
  exclusions: readonly Rect[];
  tolerance: number;
  gap: number;
  minPixels: number;
  inside: number;
  outside: number;
  ignored: number;
  groups: readonly Group[];
  hidden: { groups: number; pixels: number };
  truncated: { groups: number; pixels: number };
};

/** At most this many groups are written out; the rest are summarised. */
export const PROMPT_GROUPS = 30;

const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many = one + "s") => `${n(v)} ${v === 1 ? one : many}`;
export function box(r: Rect) {
  return `x ${r.x}, y ${r.y}, ${r.width} × ${r.height} px (right edge x ${r.x + r.width}, bottom edge y ${r.y + r.height})`;
}

export function correctionPrompt(m: PromptInput, limit = PROMPT_GROUPS): string {
  const lines: string[] = [];
  lines.push("Correction request: keep only the intended change.");
  lines.push("");
  lines.push(
    `I compared a before and an after screenshot of the same screen, both ${m.width} × ${m.height} px. ` +
      "Coordinates are image pixels measured from the top-left corner. A box is x, y, width × height; " +
      "its right and bottom edges are exclusive."
  );
  lines.push("");
  if (m.allowed) {
    lines.push(`Intended change area: ${box(m.allowed)}. ${plural(m.inside, "pixel")} changed inside it.`);
  } else {
    lines.push("No intended change area was marked, so every measured change is listed as outside.");
  }
  if (m.exclusions.length) {
    lines.push(`Ignored dynamic areas (${plural(m.ignored, "changed pixel")} not counted):`);
    m.exclusions.forEach((r, i) => lines.push(`- Exclusion ${i + 1}: ${box(r)}`));
  }
  lines.push(
    `Settings: a pixel counts as changed when a channel differs by more than ${m.tolerance} of 255. ` +
      `Changes up to ${m.gap} px apart are grouped together.` +
      (m.minPixels > 1 ? ` Groups under ${plural(m.minPixels, "pixel")} are not listed.` : "")
  );
  lines.push("");
  if (!m.outside) {
    lines.push(
      m.allowed
        ? "No pixels changed outside the intended change area at this tolerance. Nothing outside it needs correcting according to this comparison."
        : "No pixels changed at this tolerance."
    );
    return lines.join("\n");
  }
  const listed = m.groups.slice(0, limit);
  const total = m.groups.length + m.truncated.groups + m.hidden.groups;
  lines.push(
    `${plural(m.outside, "pixel")} changed ${m.allowed ? "outside the intended change area" : "in total"}, in ${plural(total, "group")}:`
  );
  for (const g of listed) lines.push(`${g.id}. ${box(g)}, ${plural(g.pixels, "changed pixel")}`);
  const unlisted = {
    groups: m.groups.length - listed.length + m.truncated.groups,
    pixels: m.groups.slice(limit).reduce((s, g) => s + g.pixels, 0) + m.truncated.pixels,
  };
  if (unlisted.groups)
    lines.push(`… and ${plural(unlisted.groups, "more group")} with ${plural(unlisted.pixels, "changed pixel")} in total.`);
  if (m.hidden.groups)
    lines.push(
      `${plural(m.hidden.groups, "smaller group")} with ${plural(m.hidden.pixels, "changed pixel")} in total ${m.hidden.groups === 1 ? "is" : "are"} below the minimum size and not listed.`
    );
  lines.push("");
  lines.push(
    "Please inspect each listed area and undo any edit there that was not part of the request, " +
      "while keeping the intended change" +
      (m.allowed ? " inside its area." : ".")
  );
  lines.push(
    "These numbers are measured pixel differences only. They do not say what caused a difference, " +
      "so check the code and the rendered page before deciding what to change."
  );
  return lines.join("\n");
}
