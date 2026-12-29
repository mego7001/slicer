import type { Language, SliceAxis, Vec3 } from '../types/slicer';

/**
 * High-contrast, matte architectural CAD/workshop pigment palette.
 * Ordered so every consecutive pair has maximum hue and luminance separation
 * against a light studio background (#EDF0F3), ensuring adjacent foam/wood
 * slices never blend into a single unreadable mass.
 */
export const SLICE_PALETTE: readonly string[] = [
  '#1F7A70', // Deep Teal
  '#D9822B', // Warm Amber
  '#3B6FA0', // Drafting Cobalt
  '#C85A48', // Terracotta
  '#5D8F52', // Sage Green
  '#8B5B9A', // Muted Plum
  '#C49B2A', // Ochre Gold
  '#2D889E', // Cerulean Slate
  '#B84F6D', // Dusty Crimson
  '#4C6B5B', // Forest Slate
  '#DE6D38', // Burnt Coral
  '#55679E', // Indigo Slate
];

/** Returns a distinct, repeatable pigment hex color for a slice index. */
export function getSliceColorHex(index: number): string {
  const safe = ((Math.trunc(index) % SLICE_PALETTE.length) + SLICE_PALETTE.length) % SLICE_PALETTE.length;
  return SLICE_PALETTE[safe];
}

/**
 * Returns a darkened ink hex color derived from a base hex color for crisp
 * edge and cut-line contrast.
 */
export function darkenHex(hex: string, factor = 0.55): string {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((num & 255) * factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/** Returns a darkened edge/cut-line ink hex matching a slice's pigment color. */
export function getSliceEdgeHex(index: number): string {
  return darkenHex(getSliceColorHex(index), 0.52);
}

/**
 * Selects which slice indices should display floating cut-line labels so text
 * stays sharp and legible without overlapping into clutter on dense models
 * (e.g., 59-slice STLs). Always includes the first slice, last slice, and
 * currently selected slice.
 */
export function getVisibleCutLabelIndices(
  totalSlices: number,
  selectedIndex: number | null,
  maxLabels = 18
): Set<number> {
  const out = new Set<number>();
  if (totalSlices <= 0) return out;

  const limit = Math.max(3, Math.trunc(maxLabels));
  if (totalSlices <= limit) {
    for (let i = 0; i < totalSlices; i++) out.add(i);
    return out;
  }

  out.add(0);
  out.add(totalSlices - 1);
  if (selectedIndex !== null && selectedIndex >= 0 && selectedIndex < totalSlices) {
    out.add(selectedIndex);
  }

  const interiorSlots = Math.max(1, limit - 2);
  const step = (totalSlices - 1) / (interiorSlots + 1);
  for (let k = 1; k <= interiorSlots; k++) {
    const idx = Math.round(k * step);
    if (idx > 0 && idx < totalSlices - 1) {
      out.add(idx);
    }
  }
  return out;
}

/**
 * Formats a concise, readable cut-line label string (slice number and optional
 * thickness) in Arabic or English.
 */
export function formatCutLineLabel(
  sliceNumber: number,
  thicknessMm: number,
  lang: Language,
  compact = false
): string {
  if (compact) return `#${sliceNumber}`;
  const rounded = Math.round(thicknessMm * 10) / 10;
  const unit = lang === 'ar' ? 'مم' : 'mm';
  return `#${sliceNumber} · ${rounded}${unit}`;
}

/**
 * Maps a 2D slice contour point (u, v) at world coordinate `posAlong` along
 * the slicing axis back into 3D world space. Matches the exact axis projection
 * used in `slicingEngine.ts`:
 *   - Y axis: u = worldX, v = worldZ, posAlong = worldY
 *   - X axis: u = worldZ, v = worldY, posAlong = worldX
 *   - Z axis: u = worldX, v = worldY, posAlong = worldZ
 */
export function contourPointToWorld3D(
  u: number,
  v: number,
  posAlong: number,
  axis: SliceAxis
): Vec3 {
  if (axis === 'Y') {
    return { x: u, y: posAlong, z: v };
  }
  if (axis === 'X') {
    return { x: posAlong, y: v, z: u };
  }
  return { x: u, y: v, z: posAlong };
}
