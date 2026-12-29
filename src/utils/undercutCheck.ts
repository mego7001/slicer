import type {
  ComputedSlice,
  OrientationRecommendation,
  PackedMesh,
  SliceAxis,
  SlicePlanItem,
  Vec3,
} from '../types/slicer';

export interface UndercutReportItem {
  sliceId: string;
  sliceNumber: number;
  hasUndercut: boolean;
  needsDoubleSided: boolean;
  overhangAreaRatio: number; // 0..1 relative to slice footprint
  downwardNormalRatio: number; // 0..1 ratio of steep downward faces inside slice band
  upwardCurveRatio: number; // 0..1 ratio of sloped surfaces curving toward +axis
  downwardCurveRatio: number; // 0..1 ratio of sloped surfaces curving toward -axis
  recommendFlip: boolean; // true when flipping 180 deg on CNC bed captures more curves
  flipCurveGainPct: number; // estimated % gain in reachable curved/sloped area when flipped 180 deg
}

/**
 * Computes per-triangle undercut severity (`0` = reachable from +toolDir, `0..1` = overhang/undercut)
 * to feed the live 3D Red Undercut Heatmap overlay in WebGL!
 * When `flippedSliceBands` is supplied, triangles inside flipped slices are evaluated from `-toolDir`
 * so the user can visually verify undercut elimination after flipping 180° on the machine.
 */
export function computeTriangleUndercutMask(
  mesh: PackedMesh,
  toolDir: Vec3 = { x: 0, y: 1, z: 0 },
  options?: {
    axis?: SliceAxis;
    targetSize?: Vec3;
    flippedBands?: Array<{ start: number; end: number }>;
  }
): Float32Array {
  const n = mesh.triangleCount;
  const mask = new Float32Array(n);
  if (n === 0) return mask;

  const tLen = Math.hypot(toolDir.x, toolDir.y, toolDir.z) || 1;
  const tx = toolDir.x / tLen;
  const ty = toolDir.y / tLen;
  const tz = toolDir.z / tLen;

  const pos = mesh.positions;
  const bands = options?.flippedBands;
  const useBands = Boolean(bands && bands.length > 0 && options?.axis && options?.targetSize);
  const axis = options?.axis ?? 'Y';
  const targetSize = options?.targetSize;
  const b = mesh.bounds;
  const sx = useBands && targetSize && b.size.x > 1e-6 ? targetSize.x / b.size.x : 1;
  const sy = useBands && targetSize && b.size.y > 1e-6 ? targetSize.y / b.size.y : 1;
  const sz = useBands && targetSize && b.size.z > 1e-6 ? targetSize.z / b.size.z : 1;

  for (let i = 0; i < n; i++) {
    const o = i * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) continue;

    let dirSign = 1;
    if (useBands && bands && targetSize) {
      const worldAlong =
        axis === 'Y'
          ? (((ay + by + cy) / 3) - b.min.y) * sy
          : axis === 'X'
            ? (((ax + bx + cx) / 3) - b.center.x) * sx + targetSize.x * 0.5
            : (((az + bz + cz) / 3) - b.center.z) * sz + targetSize.z * 0.5;
      for (let k = 0; k < bands.length; k++) {
        if (worldAlong >= bands[k].start && worldAlong <= bands[k].end) {
          dirSign = -1;
          break;
        }
      }
    }

    const dot = ((nx * tx + ny * ty + nz * tz) * dirSign) / len;
    // Negative dot below -0.15 => inaccessible overhang/undercut for 3-axis bit
    if (dot < -0.15) {
      mask[i] = Math.min(1, (-dot - 0.15) / 0.85);
    }
  }
  return mask;
}

/**
 * Evaluates candidate 3D orientations (rotX / rotY) and recommends the angle
 * minimizing total downward-facing undercut surface area on a 3-Axis CNC Router.
 */
export function findOptimalOrientation(
  mesh: PackedMesh,
  baseAxis: SliceAxis = 'Y'
): OrientationRecommendation {
  if (mesh.triangleCount === 0) {
    return { rotXDeg: 0, rotYDeg: 0, beforeUndercutPct: 0, afterUndercutPct: 0, improvementPct: 0 };
  }

  const pos = mesh.positions;
  const n = mesh.triangleCount;
  const stride = n > 120_000 ? Math.ceil(n / 120_000) : 1;

  // Pre-compute triangle normals weighted by area
  const norms: number[] = [];
  let totalArea = 0;
  for (let i = 0; i < n; i += stride) {
    const o = i * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const e1x = pos[o + 3] - ax, e1y = pos[o + 4] - ay, e1z = pos[o + 5] - az;
    const e2x = pos[o + 6] - ax, e2y = pos[o + 7] - ay, e2z = pos[o + 8] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) continue;
    norms.push(nx / len, ny / len, nz / len, len);
    totalArea += len;
  }

  const baseDir: Vec3 =
    baseAxis === 'X' ? { x: 1, y: 0, z: 0 } : baseAxis === 'Z' ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };

  const evalDir = (rxDeg: number, ryDeg: number): number => {
    const rx = (rxDeg * Math.PI) / 180;
    const ry = (ryDeg * Math.PI) / 180;
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);

    // Inverse-rotate baseDir into mesh space to test orientation fast
    const dx1 = baseDir.x * cy - baseDir.z * sy;
    const dz1 = baseDir.x * sy + baseDir.z * cy;
    const dy2 = baseDir.y * cx + dz1 * sx;
    const dz2 = -baseDir.y * sx + dz1 * cx;

    let badArea = 0;
    for (let i = 0; i < norms.length; i += 4) {
      const dot = norms[i] * dx1 + norms[i + 1] * dy2 + norms[i + 2] * dz2;
      if (dot < -0.25) {
        badArea += norms[i + 3];
      }
    }
    return totalArea > 0 ? (badArea / totalArea) * 100 : 0;
  };

  const beforePct = evalDir(0, 0);
  let bestPct = beforePct;
  let bestRx = 0;
  let bestRy = 0;

  // Sweep key angles across X and Y (includes 90° principal poses + intermediate 30° steps)
  for (let rx = -90; rx <= 90; rx += 30) {
    for (let ry = -60; ry <= 60; ry += 30) {
      const pct = evalDir(rx, ry);
      if (pct < bestPct - 0.1) {
        bestPct = pct;
        bestRx = rx;
        bestRy = ry;
      }
    }
  }

  return {
    rotXDeg: bestRx,
    rotYDeg: bestRy,
    beforeUndercutPct: Number(beforePct.toFixed(1)),
    afterUndercutPct: Number(bestPct.toFixed(1)),
    improvementPct: Number(Math.max(0, beforePct - bestPct).toFixed(1)),
  };
}

/**
 * Analyzes each computed slice for 3-Axis CNC Router undercuts / overhangs
 * AND compares normal (+axis UP) vs flipped 180° (-axis UP) reachability so
 * slices with more opposite-direction curves can be flipped on the CNC bed.
 */
export function analyzeSliceUndercuts(
  slices: ComputedSlice[],
  mesh?: PackedMesh,
  targetSize?: Vec3,
  axis: SliceAxis = 'Y'
): Record<string, UndercutReportItem> {
  const result: Record<string, UndercutReportItem> = {};
  if (slices.length === 0) return result;

  const downwardRatioByIndex = new Float32Array(slices.length);
  const upwardCurveRatioByIndex = new Float32Array(slices.length);
  const downwardCurveRatioByIndex = new Float32Array(slices.length);

  if (mesh && mesh.triangleCount > 0 && targetSize) {
    const pos = mesh.positions;
    const b = mesh.bounds;
    const sx = b.size.x > 1e-6 ? targetSize.x / b.size.x : 1;
    const sy = b.size.y > 1e-6 ? targetSize.y / b.size.y : 1;
    const sz = b.size.z > 1e-6 ? targetSize.z / b.size.z : 1;
    const bCx = b.center.x;
    const bCz = b.center.z;
    const bMinY = b.min.y;

    const axisSpan = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    const totalPlan = slices.reduce((sum, s) => sum + s.thickness, 0) || axisSpan;
    const fitRatio = axisSpan / totalPlan;
    const axisMin = axis === 'Y' ? 0 : -axisSpan * 0.5;

    const bandTotal = new Float32Array(slices.length);
    const bandDown = new Float32Array(slices.length);
    const bandUpCurve = new Float32Array(slices.length);
    const bandDownCurve = new Float32Array(slices.length);
    const stride = mesh.triangleCount > 400_000 ? Math.ceil(mesh.triangleCount / 400_000) : 1;

    for (let t = 0; t < mesh.triangleCount; t += stride) {
      const o = t * 9;
      const ax = (pos[o] - bCx) * sx, ay = (pos[o + 1] - bMinY) * sy, az = (pos[o + 2] - bCz) * sz;
      const bx = (pos[o + 3] - bCx) * sx, by = (pos[o + 4] - bMinY) * sy, bz = (pos[o + 5] - bCz) * sz;
      const cx = (pos[o + 6] - bCx) * sx, cy = (pos[o + 7] - bMinY) * sy, cz = (pos[o + 8] - bCz) * sz;

      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen < 1e-6) continue;

      const compAlongAxis = (axis === 'X' ? nx : axis === 'Y' ? ny : nz) / nLen;
      const avgAlongAxis =
        ((axis === 'X' ? ax + bx + cx : axis === 'Y' ? ay + by + cy : az + bz + cz) / 3 - axisMin) /
        fitRatio;

      for (let i = 0; i < slices.length; i++) {
        if (avgAlongAxis >= slices[i].offsetStart && avgAlongAxis <= slices[i].offsetEnd) {
          bandTotal[i] += nLen;
          if (compAlongAxis < -0.34) {
            bandDown[i] += nLen;
          }
          // Non-vertical sloped/curved faces: 0.08 < |dot| < 0.995
          if (compAlongAxis > 0.08) {
            bandUpCurve[i] += nLen;
          } else if (compAlongAxis < -0.08) {
            bandDownCurve[i] += nLen;
          }
          break;
        }
      }
    }

    for (let i = 0; i < slices.length; i++) {
      const denom = bandTotal[i];
      if (denom > 0) {
        downwardRatioByIndex[i] = bandDown[i] / denom;
        upwardCurveRatioByIndex[i] = bandUpCurve[i] / denom;
        downwardCurveRatioByIndex[i] = bandDownCurve[i] / denom;
      }
    }
  }

  for (let i = 0; i < slices.length; i++) {
    const cur = slices[i];
    const prev = i > 0 ? slices[i - 1] : null;
    const next = i < slices.length - 1 ? slices[i + 1] : null;

    let overhangAreaRatio = 0;
    let taperShrinkRatio = 0;
    if (prev && cur.outerArea > 50 && prev.outerArea > 10) {
      const growth = Math.max(0, cur.outerArea - prev.outerArea) / cur.outerArea;
      overhangAreaRatio = Math.max(overhangAreaRatio, growth);
    }
    if (next && cur.outerArea > 50 && next.outerArea > 10) {
      const holeDiff = Math.max(0, cur.holeArea - next.holeArea) / Math.max(1, cur.outerArea);
      overhangAreaRatio = Math.max(overhangAreaRatio, holeDiff);
      taperShrinkRatio = Math.max(0, cur.outerArea - next.outerArea) / cur.outerArea;
    }

    const downwardNormalRatio = downwardRatioByIndex[i];
    const upwardCurveRatio = upwardCurveRatioByIndex[i];
    const downwardCurveRatio = downwardCurveRatioByIndex[i];

    // Recommend flipping 180° on the CNC bed when opposite-side curved/sloped surface
    // exceeds normal top-side curved surface (making more contours carvable without changing W×L!)
    const hasMeshCurveAdvantage =
      downwardCurveRatio > 0.08 && downwardCurveRatio > upwardCurveRatio + 0.04;
    const hasContourOverhangAdvantage =
      !mesh && overhangAreaRatio > Math.max(0.14, taperShrinkRatio + 0.06);
    const recommendFlip = hasMeshCurveAdvantage || hasContourOverhangAdvantage;
    const rawGain = hasMeshCurveAdvantage
      ? (downwardCurveRatio - upwardCurveRatio) * 100
      : hasContourOverhangAdvantage
        ? (overhangAreaRatio - taperShrinkRatio) * 100
        : 0;
    const flipCurveGainPct = recommendFlip ? Math.max(5, Math.min(95, Math.round(rawGain))) : 0;

    const hasUndercut = overhangAreaRatio > 0.14 || downwardNormalRatio > 0.16;
    const needsDoubleSided =
      (i > 0 && i < slices.length - 1 && downwardNormalRatio > 0.22) ||
      overhangAreaRatio > 0.28;

    result[cur.id] = {
      sliceId: cur.id,
      sliceNumber: cur.number,
      hasUndercut,
      needsDoubleSided,
      overhangAreaRatio,
      downwardNormalRatio,
      upwardCurveRatio,
      downwardCurveRatio,
      recommendFlip,
      flipCurveGainPct,
    };
  }

  return result;
}

/**
 * Resolves the effective machine-bed flip boolean per slice ID from:
 * - Smart auto-flip checkbox (`autoFlipForCurves`)
 * - Per-slice manual overrides (`flipMode` on SlicePlanItem: 'auto' | 'normal' | 'flipped')
 */
export function resolveFlippedSliceIds(
  slices: ComputedSlice[],
  slicePlan: SlicePlanItem[],
  undercuts: Record<string, UndercutReportItem>,
  autoFlipForCurves: boolean
): Set<string> {
  const flipped = new Set<string>();
  const modeById = new Map<string, SlicePlanItem['flipMode']>();
  for (const item of slicePlan) {
    modeById.set(item.id, item.flipMode);
  }
  for (const s of slices) {
    const mode = modeById.get(s.id) ?? 'auto';
    if (mode === 'flipped') {
      flipped.add(s.id);
    } else if (mode === 'auto' && autoFlipForCurves && undercuts[s.id]?.recommendFlip) {
      flipped.add(s.id);
    }
  }
  return flipped;
}
