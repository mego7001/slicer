import type {
  BoundingBox2D,
  Contour2D,
  DoubleSidedFrame,
  HollowingSettings,
  MachiningSettings,
  MortiseJoint,
  ToolRadiusWarning,
  Vec2,
} from '../types/slicer';
import {
  computeBBox2D,
  isPointInsideSolidSlice,
  polygonPerimeter,
  signedPolygonArea,
} from './slicingEngine';

/**
 * Offsets a closed 2D polygon along its averaged vertex normals (miter clamped).
 * Positive `offsetMm` expands a CCW outer loop; negative shrinks it inward.
 */
export function offsetPolygon2D(pts: Vec2[], offsetMm: number): Vec2[] {
  const n = pts.length;
  if (n < 3 || Math.abs(offsetMm) < 0.01) return pts;

  const isCCW = signedPolygonArea(pts) >= 0;
  const sign = isCCW ? 1 : -1;
  const out: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const l1 = Math.hypot(dx1, dy1) || 1;
    // Outward normal for CCW is (dy, -dx)
    const n1x = (dy1 / l1) * sign;
    const n1y = (-dx1 / l1) * sign;

    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const l2 = Math.hypot(dx2, dy2) || 1;
    const n2x = (dy2 / l2) * sign;
    const n2y = (-dx2 / l2) * sign;

    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bLen = Math.hypot(bx, by);
    if (bLen < 1e-4) {
      out.push({ x: curr.x + n1x * offsetMm, y: curr.y + n1y * offsetMm });
      continue;
    }
    bx /= bLen;
    by /= bLen;
    const dot = Math.max(0.35, bx * n1x + by * n1y);
    const miter = Math.min(2.2, 1 / dot);
    out.push({
      x: curr.x + bx * offsetMm * miter,
      y: curr.y + by * offsetMm * miter,
    });
  }

  return out;
}

/**
 * Applies Machining Stock / Sanding Allowance (+mm) outward on outer contours
 * and inward on inner holes so manual finishing never shrinks final part dimensions.
 */
export function applyMachiningAllowance(
  contours: Contour2D[],
  allowanceMm: number
): Contour2D[] {
  if (!allowanceMm || Math.abs(allowanceMm) < 0.05) return contours;

  return contours.map((cnt) => {
    const dir = cnt.isHole ? -allowanceMm : allowanceMm;
    const shifted = offsetPolygon2D(cnt.points, dir);
    const sArea = signedPolygonArea(shifted);
    // Guard against inverted collapse on tiny holes
    if (Math.abs(sArea) < 4 || (Math.sign(sArea) !== Math.sign(cnt.signedArea) && cnt.area > 10)) {
      return cnt;
    }
    return {
      ...cnt,
      points: shifted,
      signedArea: sArea,
      area: Math.abs(sArea),
      perimeter: polygonPerimeter(shifted),
      bbox: computeBBox2D(shifted),
    };
  });
}

/**
 * Places rectangular Mortise & Tenon keyed joints inside the slice body to prevent
 * layer rotation during glue-up and assembly.
 */
export function computeMortiseAndTenonJoints(
  contours: Contour2D[],
  bbox: BoundingBox2D,
  machining: MachiningSettings
): MortiseJoint[] {
  if (!machining.mortiseEnabled) return [];
  const outers = contours.filter((c) => !c.isHole);
  if (outers.length === 0) return [];
  const main = outers[0];
  const bb = main.bbox;
  const minDim = Math.min(bb.width, bb.height);
  const w = Math.max(6, machining.mortiseWidthMm);
  const len = Math.max(10, machining.mortiseLengthMm);
  if (minDim < Math.max(w, len) * 2.2) return [];

  const cx = (bb.minX + bb.maxX) * 0.5;
  const cy = (bb.minY + bb.maxY) * 0.5;
  const horizontal = bb.width >= bb.height;
  const offset = horizontal ? bb.width * 0.18 : bb.height * 0.18;

  const candidates: Array<{ x: number; y: number; angleDeg: number }> = horizontal
    ? [
        { x: cx - offset, y: cy, angleDeg: 0 },
        { x: cx + offset, y: cy, angleDeg: 0 },
      ]
    : [
        { x: cx, y: cy - offset, angleDeg: 90 },
        { x: cx, y: cy + offset, angleDeg: 90 },
      ];

  const joints: MortiseJoint[] = [];
  for (const c of candidates) {
    if (isPointInsideSolidSlice({ x: c.x, y: c.y }, contours)) {
      joints.push({
        x: c.x,
        y: c.y,
        width: w + Math.max(0, machining.mortiseToleranceMm),
        length: len + Math.max(0, machining.mortiseToleranceMm),
        angleDeg: c.angleDeg,
        depthMm: Math.max(3, machining.mortiseDepthMm),
      });
    }
  }

  // Fallback to single center key if offset fell inside a hole
  if (joints.length === 0) {
    const center = { x: (bbox.minX + bbox.maxX) * 0.5, y: (bbox.minY + bbox.maxY) * 0.5 };
    if (isPointInsideSolidSlice(center, contours)) {
      joints.push({
        x: center.x,
        y: center.y,
        width: w + Math.max(0, machining.mortiseToleranceMm),
        length: len + Math.max(0, machining.mortiseToleranceMm),
        angleDeg: horizontal ? 0 : 90,
        depthMm: Math.max(3, machining.mortiseDepthMm),
      });
    }
  }

  return joints;
}

/**
 * Smart Hollowing with Internal Ribs:
 * Generates real recessed cavity polygons inside the slice body (inset by `wallThicknessMm`)
 * divided into rib-supported structural bays spaced by `ribSpacingMm` to save foam/wood!
 */
export function computeSmartHollowing(
  contours: Contour2D[],
  settings: HollowingSettings
): { cavities: Contour2D[]; savingsPct: number } {
  if (!settings.enabled || contours.length === 0) {
    return { cavities: [], savingsPct: 0 };
  }

  const outers = contours.filter((c) => !c.isHole);
  const holes = contours.filter((c) => c.isHole);
  if (outers.length === 0) return { cavities: [], savingsPct: 0 };

  const wall = Math.max(8, settings.wallThicknessMm);
  const ribSpacing = Math.max(30, settings.ribSpacingMm);
  const ribThick = Math.max(6, settings.ribThicknessMm);

  const solidArea = Math.max(
    1,
    outers.reduce((s, c) => s + c.area, 0) - holes.reduce((s, c) => s + c.area, 0)
  );

  const cavities: Contour2D[] = [];
  let totalCavityArea = 0;

  for (const outer of outers) {
    const bb = outer.bbox;
    if (Math.min(bb.width, bb.height) < wall * 2.8) continue;

    // Fast inset safety region bounded by wall thickness
    const innerMinX = bb.minX + wall;
    const innerMaxX = bb.maxX - wall;
    const innerMinY = bb.minY + wall;
    const innerMaxY = bb.maxY - wall;
    const innerW = innerMaxX - innerMinX;
    const innerH = innerMaxY - innerMinY;
    if (innerW < 20 || innerH < 20) continue;

    // Partition interior into structural cells separated by ribs
    const cols = Math.max(1, Math.floor(innerW / ribSpacing));
    const rows = Math.max(1, Math.floor(innerH / ribSpacing));
    const cellW = (innerW - (cols - 1) * ribThick) / cols;
    const cellH = (innerH - (rows - 1) * ribThick) / rows;
    if (cellW < 14 || cellH < 14) continue;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x0 = innerMinX + c * (cellW + ribThick);
        const y0 = innerMinY + r * (cellH + ribThick);
        const x1 = x0 + cellW;
        const y1 = y0 + cellH;
        const cx = (x0 + x1) * 0.5;
        const cy = (y0 + y1) * 0.5;

        // Verify all 4 corners + center stay cleanly inside the solid region (respecting wall!)
        const testPts: Vec2[] = [
          { x: cx, y: cy },
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ];
        if (!testPts.every((p) => isPointInsideSolidSlice(p, contours))) {
          continue;
        }

        // Also ensure no existing hole collides inside this bay
        const hasHoleInside = holes.some(
          (h) =>
            h.bbox.maxX >= x0 - 4 &&
            h.bbox.minX <= x1 + 4 &&
            h.bbox.maxY >= y0 - 4 &&
            h.bbox.minY <= y1 + 4
        );
        if (hasHoleInside) continue;

        // CW rectangle cavity contour
        const pts: Vec2[] = [
          { x: x0, y: y0 },
          { x: x0, y: y1 },
          { x: x1, y: y1 },
          { x: x1, y: y0 },
        ];
        const area = cellW * cellH;
        totalCavityArea += area;
        cavities.push({
          points: pts,
          isHole: true,
          area,
          signedArea: -area,
          perimeter: (cellW + cellH) * 2,
          bbox: computeBBox2D(pts),
          depth: 1,
        });
      }
    }
  }

  const savingsPct = Math.min(78, Math.max(0, (totalCavityArea / solidArea) * 100));
  return { cavities, savingsPct };
}

/**
 * Tool Radius Accessibility Check:
 * Flags sharp concave corners whose interior turning angle or short edge chord
 * cannot be cleanly reached by a round CNC router bit of `toolDiameterMm`.
 */
export function checkToolRadiusAccessibility(
  contours: Contour2D[],
  toolDiameterMm: number
): ToolRadiusWarning[] {
  const toolRadius = Math.max(0.5, toolDiameterMm * 0.5);
  const warnings: ToolRadiusWarning[] = [];

  for (const cnt of contours) {
    const pts = cnt.points;
    const n = pts.length;
    if (n < 4) continue;
    const isCCW = cnt.signedArea >= 0;

    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];

      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 < 0.5 || l2 < 0.5) continue;

      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
      const angleDeg = (Math.acos(dot) * 180) / Math.PI;
      const cross = v1x * v2y - v1y * v2x;
      // Detect sharp concave inside corners tighter than ~100 degrees
      const isConcave = isCCW ? cross > 0 : cross < 0;

      if (isConcave && angleDeg < 100 && Math.min(l1, l2) < toolRadius * 6) {
        warnings.push({
          x: curr.x,
          y: curr.y,
          radiusMm: toolRadius,
          angleDeg,
        });
        if (warnings.length >= 24) return warnings;
      }
    }
  }

  return warnings;
}

/**
 * Generates a symmetric Double-Sided Machining Boundary Frame + 4 Flip Dowels
 * around a slice so operators can flip stock 180° on the CNC router with exact alignment.
 */
export function computeDoubleSidedFlipFrame(
  bbox: BoundingBox2D,
  frameMarginMm = 28,
  flipDowelDiameterMm = 10
): DoubleSidedFrame {
  const m = Math.max(12, frameMarginMm);
  const outerRect: BoundingBox2D = {
    minX: bbox.minX - m,
    minY: bbox.minY - m,
    maxX: bbox.maxX + m,
    maxY: bbox.maxY + m,
    width: bbox.width + m * 2,
    height: bbox.height + m * 2,
  };
  const inset = m * 0.5;
  const cx = (outerRect.minX + outerRect.maxX) * 0.5;
  const cy = (outerRect.minY + outerRect.maxY) * 0.5;
  const flipDowels = [
    { x: outerRect.minX + inset, y: cy, diameter: flipDowelDiameterMm },
    { x: outerRect.maxX - inset, y: cy, diameter: flipDowelDiameterMm },
    { x: cx, y: outerRect.minY + inset, diameter: flipDowelDiameterMm },
    { x: cx, y: outerRect.maxY - inset, diameter: flipDowelDiameterMm },
  ];

  return { outerRect, flipDowels };
}
