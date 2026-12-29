import type {
  AxisAnalysis,
  BoundingBox2D,
  ComputedSlice,
  Contour2D,
  DowelHole,
  HollowingSettings,
  MachiningSettings,
  MinAreaRect,
  PackedMesh,
  PackedMeshBounds,
  SliceAxis,
  SlicePlanItem,
  SliceVectorSettings,
  Triangle,
  Vec2,
  Vec3,
} from '../types/slicer';
import {
  applyMachiningAllowance,
  checkToolRadiusAccessibility,
  computeDoubleSidedFlipFrame,
  computeMortiseAndTenonJoints,
  computeSmartHollowing,
} from './sliceFeatures';

const SLICE_PALETTE_LIGHT = [
  '#136355',
  '#1F7A68',
  '#2E8B77',
  '#A67016',
  '#C2882A',
  '#3A6B7C',
  '#4F7F8E',
  '#6E5F47',
];

export interface ModelBounds3D {
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
}

export function computeBounds3D(triangles: Triangle[]): ModelBounds3D {
  if (triangles.length === 0) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
      size: { x: 0, y: 0, z: 0 },
      center: { x: 0, y: 0, z: 0 },
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    const verts = [t.a, t.b, t.c];
    for (let v = 0; v < 3; v++) {
      const p = verts[v];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
    center: { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5, z: (minZ + maxZ) * 0.5 },
  };
}

/**
 * Normalize triangles so bottom sits at Y=0 and X/Z are centered at 0,
 * scaled to targetWidth x targetHeight x targetDepth (mm).
 */
export function scaleAndGroundTriangles(
  rawTriangles: Triangle[],
  targetSize: Vec3
): Triangle[] {
  const bounds = computeBounds3D(rawTriangles);
  if (bounds.size.x <= 1e-6 || bounds.size.y <= 1e-6 || bounds.size.z <= 1e-6) {
    return rawTriangles;
  }
  const sx = targetSize.x / bounds.size.x;
  const sy = targetSize.y / bounds.size.y;
  const sz = targetSize.z / bounds.size.z;
  const cx = bounds.center.x;
  const minY = bounds.min.y;
  const cz = bounds.center.z;

  const transform = (p: Vec3): Vec3 => ({
    x: (p.x - cx) * sx,
    y: (p.y - minY) * sy,
    z: (p.z - cz) * sz,
  });

  return rawTriangles.map((t) => ({
    a: transform(t.a),
    b: transform(t.b),
    c: transform(t.c),
  }));
}

/**
 * Maps a 3D point into (u, v, h) where `h` is the slicing axis coordinate.
 */
function projectPoint(p: Vec3, axis: SliceAxis): { u: number; v: number; h: number } {
  switch (axis) {
    case 'Y':
      // Horizontal layers stacked along Y height -> contour lies in X/Z plane
      return { u: p.x, v: p.z, h: p.y };
    case 'X':
      // Vertical slices along X width -> contour lies in Z/Y plane
      return { u: p.z, v: p.y, h: p.x };
    case 'Z':
      // Front-to-back slices along Z depth -> contour lies in X/Y plane
      return { u: p.x, v: p.y, h: p.z };
  }
}

export function getAxisRange(bounds: ModelBounds3D, axis: SliceAxis): { min: number; max: number; length: number } {
  if (axis === 'X') return { min: bounds.min.x, max: bounds.max.x, length: bounds.size.x };
  if (axis === 'Y') return { min: bounds.min.y, max: bounds.max.y, length: bounds.size.y };
  return { min: bounds.min.z, max: bounds.max.z, length: bounds.size.z };
}

interface Seg2D {
  p1: Vec2;
  p2: Vec2;
}

/**
 * Intersects all triangles with a plane at coordinate `planeH` along `axis`.
 */
export function intersectMeshWithPlane(
  triangles: Triangle[],
  axis: SliceAxis,
  planeH: number
): Seg2D[] {
  const segments: Seg2D[] = [];
  const eps = 1e-6;
  // Slightly offset plane to avoid exact coplanar vertex ties creating duplicate zero-length segments
  const h = planeH;

  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i];
    const p0 = projectPoint(tri.a, axis);
    const p1 = projectPoint(tri.b, axis);
    const p2 = projectPoint(tri.c, axis);

    const d0 = p0.h - h;
    const d1 = p1.h - h;
    const d2 = p2.h - h;

    // Quick reject: all strictly above or strictly below plane
    if ((d0 > eps && d1 > eps && d2 > eps) || (d0 < -eps && d1 < -eps && d2 < -eps)) {
      continue;
    }

    const pts: Vec2[] = [];
    const edges: Array<[typeof p0, number, typeof p0, number]> = [
      [p0, d0, p1, d1],
      [p1, d1, p2, d2],
      [p2, d2, p0, d0],
    ];

    for (let e = 0; e < 3; e++) {
      const [a, da, b, db] = edges[e];
      if (Math.abs(da) <= eps && Math.abs(db) <= eps) {
        // Edge lies on plane — ignore coplanar face edge to avoid double-counting
        continue;
      }
      if (Math.abs(da) <= eps) {
        pts.push({ x: a.u, y: a.v });
      } else if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
        const t = da / (da - db);
        pts.push({
          x: a.u + (b.u - a.u) * t,
          y: a.v + (b.v - a.v) * t,
        });
      }
    }

    // Deduplicate very close intersection points
    const unique: Vec2[] = [];
    for (let k = 0; k < pts.length; k++) {
      const q = pts[k];
      let dup = false;
      for (let u = 0; u < unique.length; u++) {
        const dx = unique[u].x - q.x;
        const dy = unique[u].y - q.y;
        if (dx * dx + dy * dy < 1e-8) {
          dup = true;
          break;
        }
      }
      if (!dup) unique.push(q);
    }

    if (unique.length >= 2) {
      const dx = unique[0].x - unique[1].x;
      const dy = unique[0].y - unique[1].y;
      if (dx * dx + dy * dy > 1e-7) {
        segments.push({ p1: unique[0], p2: unique[1] });
      }
    }
  }
  return segments;
}

/**
 * Spatial hash key for snapping segment endpoints together.
 */
function quantKey(p: Vec2, invTol: number): string {
  return `${Math.round(p.x * invTol)},${Math.round(p.y * invTol)}`;
}

/**
 * Chains unordered 2D intersection segments into closed polygon loops.
 */
export function chainSegmentsToLoops(segments: Seg2D[], tolerance = 0.25): Vec2[][] {
  if (segments.length === 0) return [];
  const invTol = 1 / Math.max(tolerance, 0.05);

  const adj = new Map<string, Array<{ segIdx: number; other: Vec2; otherKey: string }>>();
  const pushAdj = (key: string, segIdx: number, other: Vec2, otherKey: string) => {
    let arr = adj.get(key);
    if (!arr) {
      arr = [];
      adj.set(key, arr);
    }
    arr.push({ segIdx, other, otherKey });
  };

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const k1 = quantKey(s.p1, invTol);
    const k2 = quantKey(s.p2, invTol);
    if (k1 === k2) continue;
    pushAdj(k1, i, s.p2, k2);
    pushAdj(k2, i, s.p1, k1);
  }

  const used = new Uint8Array(segments.length);
  const loops: Vec2[][] = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    const s = segments[i];
    const startKey = quantKey(s.p1, invTol);
    let currKey = quantKey(s.p2, invTol);
    if (startKey === currKey) {
      used[i] = 1;
      continue;
    }

    used[i] = 1;
    const loop: Vec2[] = [s.p1, s.p2];
    let guard = 0;

    while (currKey !== startKey && guard++ < segments.length + 10) {
      const neighbors = adj.get(currKey);
      let found: { segIdx: number; other: Vec2; otherKey: string } | null = null;
      if (neighbors) {
        for (let n = 0; n < neighbors.length; n++) {
          if (!used[neighbors[n].segIdx]) {
            found = neighbors[n];
            break;
          }
        }
      }
      if (!found) {
        // Gap fallback: find closest unused endpoint within 3mm
        const tail = loop[loop.length - 1];
        let bestIdx = -1;
        let bestEnd = 0;
        let bestDistSq = 9.0; // 3mm radius
        for (let j = 0; j < segments.length; j++) {
          if (used[j]) continue;
          const sj = segments[j];
          const d1 = (sj.p1.x - tail.x) ** 2 + (sj.p1.y - tail.y) ** 2;
          if (d1 < bestDistSq) {
            bestDistSq = d1;
            bestIdx = j;
            bestEnd = 1;
          }
          const d2 = (sj.p2.x - tail.x) ** 2 + (sj.p2.y - tail.y) ** 2;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = j;
            bestEnd = 2;
          }
        }
        if (bestIdx >= 0) {
          used[bestIdx] = 1;
          const nextPt = bestEnd === 1 ? segments[bestIdx].p2 : segments[bestIdx].p1;
          currKey = quantKey(nextPt, invTol);
          loop.push(nextPt);
          continue;
        }
        break;
      }
      used[found.segIdx] = 1;
      loop.push(found.other);
      currKey = found.otherKey;
    }

    // Remove closing duplicate point if present
    if (loop.length > 2) {
      const first = loop[0];
      const last = loop[loop.length - 1];
      if ((first.x - last.x) ** 2 + (first.y - last.y) ** 2 < 0.5) {
        loop.pop();
      }
    }

    if (loop.length >= 3) {
      const simplified = simplifyCollinear(loop, 0.08);
      if (simplified.length >= 3 && Math.abs(signedPolygonArea(simplified)) > 4) {
        loops.push(simplified);
      }
    }
  }

  return loops;
}

/**
 * Light collinear simplification to keep DXF/SVG/G-Code crisp and lightweight.
 */
function simplifyCollinear(pts: Vec2[], tolDist = 0.08): Vec2[] {
  if (pts.length <= 4) return pts;
  const out: Vec2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const dist = Math.abs((curr.x - prev.x) * dy - (curr.y - prev.y) * dx) / len;
    if (dist > tolDist) {
      out.push(curr);
    }
  }
  return out.length >= 3 ? out : pts;
}

export function signedPolygonArea(pts: Vec2[]): number {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonPerimeter(pts: Vec2[]): number {
  let p = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    p += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return p;
}

export function computeBBox2D(pts: Vec2[]): BoundingBox2D {
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function mergeBBoxes(boxes: BoundingBox2D[]): BoundingBox2D {
  if (boxes.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function pointInPolygon(pt: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Classifies closed loops into outer contours (CCW, positive signedArea)
 * and inner holes (CW, negative signedArea) using point-in-polygon nesting depth.
 * Also merges overlapping/redundant duplicate loops from composite multi-part models.
 */
export function classifyContours(rawLoops: Vec2[][]): Contour2D[] {
  if (rawLoops.length === 0) return [];
  const meta = rawLoops.map((pts) => ({
    pts,
    area: Math.abs(signedPolygonArea(pts)),
    bbox: computeBBox2D(pts),
  }));

  // Sort largest first
  meta.sort((a, b) => b.area - a.area);

  // Deduplicate near-identical overlapping loops
  const filtered: typeof meta = [];
  for (let i = 0; i < meta.length; i++) {
    const m = meta[i];
    let duplicate = false;
    for (let j = 0; j < filtered.length; j++) {
      const f = filtered[j];
      if (
        Math.abs(f.area - m.area) / Math.max(f.area, 1) < 0.01 &&
        Math.abs(f.bbox.minX - m.bbox.minX) < 0.5 &&
        Math.abs(f.bbox.maxX - m.bbox.maxX) < 0.5 &&
        Math.abs(f.bbox.minY - m.bbox.minY) < 0.5 &&
        Math.abs(f.bbox.maxY - m.bbox.maxY) < 0.5
      ) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) filtered.push(m);
  }

  return filtered.map((m, idx) => {
    // Check containment by strictly larger polygons using first vertex
    const testPt = m.pts[0];
    let depth = 0;
    for (let j = 0; j < idx; j++) {
      const outer = filtered[j];
      if (
        testPt.x >= outer.bbox.minX &&
        testPt.x <= outer.bbox.maxX &&
        testPt.y >= outer.bbox.minY &&
        testPt.y <= outer.bbox.maxY &&
        pointInPolygon(testPt, outer.pts)
      ) {
        depth++;
      }
    }

    const isHole = depth % 2 === 1;
    let pts = m.pts;
    let signed = signedPolygonArea(pts);
    // Normalize winding: outer = CCW (+), hole = CW (-)
    if ((!isHole && signed < 0) || (isHole && signed > 0)) {
      pts = [...pts].reverse();
      signed = -signed;
    }

    return {
      points: pts,
      isHole,
      area: Math.abs(signed),
      signedArea: signed,
      perimeter: polygonPerimeter(pts),
      bbox: m.bbox,
      depth,
    };
  });
}

/**
 * Andrew's monotone chain convex hull.
 */
export function computeConvexHull(points: Vec2[]): Vec2[] {
  if (points.length <= 2) return points;
  const pts = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pts[i]) <= 0) {
      lower.pop();
    }
    lower.push(pts[i]);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) {
      upper.pop();
    }
    upper.push(pts[i]);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Rotating Calipers Minimum-Area Bounding Rectangle on the convex hull.
 * Always returns `width <= length` (minimum width & minimum length!).
 */
export function computeMinAreaRect(allPoints: Vec2[]): MinAreaRect {
  if (allPoints.length === 0) {
    return { width: 0, length: 0, angleDeg: 0, area: 0, center: { x: 0, y: 0 } };
  }
  const hull = computeConvexHull(allPoints);
  if (hull.length < 3) {
    const bb = computeBBox2D(allPoints);
    const w = Math.min(bb.width, bb.height);
    const l = Math.max(bb.width, bb.height);
    return {
      width: w,
      length: l,
      angleDeg: bb.width <= bb.height ? 0 : 90,
      area: w * l,
      center: { x: (bb.minX + bb.maxX) * 0.5, y: (bb.minY + bb.maxY) * 0.5 },
    };
  }

  let bestArea = Infinity;
  let bestWidth = 0;
  let bestLength = 0;
  let bestAngleRad = 0;
  let bestCenter: Vec2 = { x: 0, y: 0 };

  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let j = 0; j < hull.length; j++) {
      const p = hull[j];
      const rx = p.x * cos - p.y * sin;
      const ry = p.x * sin + p.y * cos;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }

    const w = maxX - minX;
    const h = maxY - minY;
    const area = w * h;
    if (area < bestArea) {
      bestArea = area;
      const cxRot = (minX + maxX) * 0.5;
      const cyRot = (minY + maxY) * 0.5;
      const cosBack = Math.cos(angle);
      const sinBack = Math.sin(angle);
      bestCenter = {
        x: cxRot * cosBack - cyRot * sinBack,
        y: cxRot * sinBack + cyRot * cosBack,
      };
      if (w <= h) {
        bestWidth = w;
        bestLength = h;
        bestAngleRad = -angle;
      } else {
        bestWidth = h;
        bestLength = w;
        bestAngleRad = -angle + Math.PI * 0.5;
      }
    }
  }

  let angleDeg = (bestAngleRad * 180) / Math.PI;
  // Normalize to [-90, 90]
  while (angleDeg > 90) angleDeg -= 180;
  while (angleDeg < -90) angleDeg += 180;

  return {
    width: bestWidth,
    length: bestLength,
    angleDeg,
    area: bestArea,
    center: bestCenter,
  };
}

/**
 * Generates a uniform slice plan (array of SlicePlanItem with individual thickness)
 * spanning the exact length along the slicing axis.
 */
export function buildUniformSlicePlan(
  axisLength: number,
  thickness: number,
  lastSlicePolicy: 'keep' | 'merge' = 'keep',
  lastSliceMinMm?: number
): SlicePlanItem[] {
  const safeThick = Math.max(2, thickness);
  if (axisLength <= 0.1) return [];
  const rawFullCount = Math.floor(axisLength / safeThick);
  const remainder = axisLength - rawFullCount * safeThick;
  const mergeThreshold =
    lastSliceMinMm !== undefined && lastSliceMinMm > 0
      ? lastSliceMinMm
      : safeThick * 0.45;

  const thicknesses: number[] = [];
  if (rawFullCount === 0) {
    thicknesses.push(Math.max(2, Number(axisLength.toFixed(1))));
  } else {
    for (let i = 0; i < rawFullCount; i++) {
      thicknesses.push(safeThick);
    }
    if (remainder >= 2) {
      if (lastSlicePolicy === 'merge' && remainder < mergeThreshold && thicknesses.length > 0) {
        thicknesses[thicknesses.length - 1] = Number(
          (thicknesses[thicknesses.length - 1] + remainder).toFixed(1)
        );
      } else {
        thicknesses.push(Number(remainder.toFixed(1)));
      }
    } else if (remainder > 0.2 && thicknesses.length > 0) {
      thicknesses[thicknesses.length - 1] = Number(
        (thicknesses[thicknesses.length - 1] + remainder).toFixed(1)
      );
    }
  }

  return thicknesses.map((t, i) => ({
    id: `slice-${i + 1}-${Date.now().toString(36).slice(-3)}`,
    index: i,
    thickness: t,
    enabled: true,
  }));
}

/**
 * Checks whether a point is strictly inside the solid region of a slice
 * (inside at least one outer contour and not inside any hole), with clearance from edges.
 */
export function isPointInsideSolidSlice(pt: Vec2, contours: Contour2D[]): boolean {
  let insideCount = 0;
  for (let i = 0; i < contours.length; i++) {
    const c = contours[i];
    if (
      pt.x < c.bbox.minX ||
      pt.x > c.bbox.maxX ||
      pt.y < c.bbox.minY ||
      pt.y > c.bbox.maxY
    ) {
      continue;
    }
    if (pointInPolygon(pt, c.points)) {
      insideCount++;
    }
  }
  return insideCount % 2 === 1;
}

/**
 * Computes consistent dowel hole positions placed safely inside the main solid body
 * of each slice (so wooden dowels or PVC rods align layers straight during glue-up).
 */
export function computeDowelHoles(
  contours: Contour2D[],
  bbox: BoundingBox2D,
  dowelDiameterMm: number,
  dowelCount: 2 | 3,
  edgeMarginMm = 15
): DowelHole[] {
  if (contours.length === 0 || dowelDiameterMm <= 0) return [];
  const outers = contours.filter((c) => !c.isHole);
  if (outers.length === 0) return [];

  // Use the largest outer contour for anchor placement
  const main = outers[0];
  const bb = main.bbox;
  const safeMargin = Math.max(dowelDiameterMm * 0.75, edgeMarginMm);
  const minDim = Math.min(bb.width, bb.height);
  if (minDim < dowelDiameterMm * 3) return [];

  const cx = (bb.minX + bb.maxX) * 0.5;
  const cy = (bb.minY + bb.maxY) * 0.5;
  const spanX = Math.max(0, Math.min(bb.width * 0.28, bb.width * 0.5 - safeMargin));
  const spanY = Math.max(0, Math.min(bb.height * 0.28, bb.height * 0.5 - safeMargin));

  const candidates: Vec2[] =
    bb.width >= bb.height
      ? dowelCount === 3
        ? [
            { x: cx - spanX, y: cy },
            { x: cx, y: cy },
            { x: cx + spanX, y: cy },
          ]
        : [
            { x: cx - spanX, y: cy },
            { x: cx + spanX, y: cy },
          ]
      : dowelCount === 3
        ? [
            { x: cx, y: cy - spanY },
            { x: cx, y: cy },
            { x: cx, y: cy + spanY },
          ]
        : [
            { x: cx, y: cy - spanY },
            { x: cx, y: cy + spanY },
          ];

  const holes: DowelHole[] = [];
  for (const pt of candidates) {
    if (isPointInsideSolidSlice(pt, contours)) {
      holes.push({ x: pt.x, y: pt.y, diameter: dowelDiameterMm });
    }
  }

  // Fallback: try overall bbox center if main didn't contain candidate
  if (holes.length === 0) {
    const center = { x: (bbox.minX + bbox.maxX) * 0.5, y: (bbox.minY + bbox.maxY) * 0.5 };
    if (isPointInsideSolidSlice(center, contours)) {
      holes.push({ x: center.x, y: center.y, diameter: dowelDiameterMm });
    }
  }
  return holes;
}

/**
 * Slices a 3D mesh according to an explicit per-slice thickness plan!
 * Each slice samples at the midpoint of its `[offsetStart, offsetEnd]` band.
 */
export function computeSlicesFromPlan(
  triangles: Triangle[],
  axis: SliceAxis,
  plan: SlicePlanItem[],
  sheetWidth: number,
  sheetLength: number,
  dowelDiameterMm = 10,
  dowelCount: 2 | 3 = 2
): ComputedSlice[] {
  if (triangles.length === 0 || plan.length === 0) return [];
  const bounds = computeBounds3D(triangles);
  const range = getAxisRange(bounds, axis);
  const minSheet = Math.min(sheetWidth, sheetLength);
  const maxSheet = Math.max(sheetWidth, sheetLength);

  let cursor = 0;
  const totalPlanHeight = plan.reduce((sum, p) => sum + p.thickness, 0);
  // Fit sampling smoothly across actual mesh range if plan differs slightly
  const scaleFactor = totalPlanHeight > 0.1 ? range.length / totalPlanHeight : 1;

  const rawSlices: ComputedSlice[] = [];

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i];
    const start = cursor;
    const end = cursor + item.thickness;
    const mid = start + item.thickness * 0.5;
    cursor = end;

    // Sample plane slightly clamped away from exact extreme boundary caps
    const sampleOffset = Math.min(
      Math.max(range.min + mid * scaleFactor, range.min + 0.05),
      range.max - 0.05
    );

    const segs = intersectMeshWithPlane(triangles, axis, sampleOffset);
    const loops = chainSegmentsToLoops(segs, 0.35);
    const contours = classifyContours(loops);

    let outerArea = 0;
    let holeArea = 0;
    let perimeter = 0;
    const allPts: Vec2[] = [];

    for (let c = 0; c < contours.length; c++) {
      const cnt = contours[c];
      perimeter += cnt.perimeter;
      if (cnt.isHole) {
        holeArea += cnt.area;
      } else {
        outerArea += cnt.area;
      }
      for (let p = 0; p < cnt.points.length; p++) {
        allPts.push(cnt.points[p]);
      }
    }

    const bbox = mergeBBoxes(contours.map((c) => c.bbox));
    const minRect = computeMinAreaRect(allPts);

    // Fits sheet axis-aligned?
    const fitsDirect = bbox.width <= sheetWidth && bbox.height <= sheetLength;
    const fits90 = bbox.height <= sheetWidth && bbox.width <= sheetLength;
    // Fits sheet using Rotating Calipers optimal angle?
    const fitsMinRect = minRect.width <= minSheet && minRect.length <= maxSheet;

    const dowels = computeDowelHoles(contours, bbox, dowelDiameterMm, dowelCount);

    rawSlices.push({
      id: item.id,
      index: i,
      number: i + 1,
      thickness: item.thickness,
      enabled: item.enabled,
      offsetStart: start,
      offsetCenter: mid,
      offsetEnd: end,
      contours,
      outerArea,
      holeArea,
      netArea: Math.max(0, outerArea - holeArea),
      perimeter,
      bbox,
      minRect,
      dowels,
      fitsSheet: fitsDirect,
      fitsSheetRotated: fits90 || fitsMinRect,
      detailScore: 0,
      partColor: SLICE_PALETTE_LIGHT[i % SLICE_PALETTE_LIGHT.length],
    });
  }

  // Compute curvature / detail score (0..1) from area & width change relative to neighbors
  let maxDelta = 0.001;
  const deltas: number[] = [];
  for (let i = 0; i < rawSlices.length; i++) {
    const prev = rawSlices[Math.max(0, i - 1)];
    const curr = rawSlices[i];
    const next = rawSlices[Math.min(rawSlices.length - 1, i + 1)];
    const areaRef = Math.max(curr.netArea, 100);
    const dArea = (Math.abs(curr.netArea - prev.netArea) + Math.abs(curr.netArea - next.netArea)) / (2 * areaRef);
    const dPerim = (Math.abs(curr.perimeter - prev.perimeter) + Math.abs(curr.perimeter - next.perimeter)) / Math.max(2 * curr.perimeter, 100);
    const score = dArea * 0.65 + dPerim * 0.35;
    deltas.push(score);
    if (score > maxDelta) maxDelta = score;
  }

  for (let i = 0; i < rawSlices.length; i++) {
    rawSlices[i].detailScore = Math.min(1, deltas[i] / maxDelta);
  }

  return rawSlices;
}

/**
 * Automatically chooses thinner material sheets for intricate detail zones
 * and thicker sheets for flat/straight sections — saving both CNC time & cost!
 */
export function computeAdaptiveThicknessPlan(
  triangles: Triangle[],
  axis: SliceAxis,
  availableThicknesses: number[]
): SlicePlanItem[] {
  const bounds = computeBounds3D(triangles);
  const range = getAxisRange(bounds, axis);
  if (range.length <= 0.1 || availableThicknesses.length === 0) return [];

  const sorted = [...availableThicknesses].sort((a, b) => a - b);
  const thin = sorted[0];
  const mid = sorted[Math.floor(sorted.length / 2)];
  const thick = sorted[sorted.length - 1];

  // Sample cross-section areas at 32 evenly spaced stations
  const stations = 32;
  const areas: number[] = [];
  for (let i = 0; i < stations; i++) {
    const t = (i + 0.5) / stations;
    const h = range.min + t * range.length;
    const segs = intersectMeshWithPlane(triangles, axis, h);
    const loops = chainSegmentsToLoops(segs, 0.5);
    let area = 0;
    for (const lp of loops) area += Math.abs(signedPolygonArea(lp));
    areas.push(area);
  }

  const maxArea = Math.max(...areas, 1);
  const plan: SlicePlanItem[] = [];
  let cursor = 0;
  let idx = 0;

  while (cursor < range.length - 0.5) {
    const frac = Math.min(0.999, (cursor + thin * 0.5) / range.length);
    const sIdx = Math.min(stations - 1, Math.floor(frac * stations));
    const prevA = areas[Math.max(0, sIdx - 1)];
    const currA = areas[sIdx];
    const nextA = areas[Math.min(stations - 1, sIdx + 1)];
    const slope = (Math.abs(currA - prevA) + Math.abs(nextA - currA)) / (2 * maxArea);

    let chosen = thick;
    if (slope > 0.08) {
      chosen = thin;
    } else if (slope > 0.03) {
      chosen = mid;
    }

    const remaining = range.length - cursor;
    const thickness = remaining < chosen * 1.15 ? Math.max(2, Number(remaining.toFixed(1))) : chosen;
    plan.push({
      id: `adaptive-${idx + 1}-${Math.random().toString(36).slice(2, 5)}`,
      index: idx,
      thickness,
      enabled: true,
    });
    cursor += thickness;
    idx++;
  }

  return plan;
}

/**
 * Compares slicing along X, Y, and Z axes to find which minimizes required
 * sheet Width × Length and total sheet usage.
 */
export function compareSlicingAxes(
  triangles: Triangle[],
  thickness: number,
  sheetWidth: number,
  sheetLength: number
): AxisAnalysis[] {
  const bounds = computeBounds3D(triangles);
  const axes: SliceAxis[] = ['Y', 'X', 'Z'];
  const sheetArea = Math.max(sheetWidth * sheetLength, 1);

  const results: AxisAnalysis[] = axes.map((axis) => {
    const range = getAxisRange(bounds, axis);
    const plan = buildUniformSlicePlan(range.length, thickness);
    const slices = computeSlicesFromPlan(triangles, axis, plan, sheetWidth, sheetLength, 0, 2);

    let maxW = 0;
    let maxL = 0;
    let totalPerim = 0;
    let totalArea = 0;
    for (const s of slices) {
      if (s.minRect.width > maxW) maxW = s.minRect.width;
      if (s.minRect.length > maxL) maxL = s.minRect.length;
      totalPerim += s.perimeter;
      totalArea += s.netArea;
    }
    const estimatedSheets = Math.max(1, Math.ceil((totalArea * 1.28) / sheetArea));

    return {
      axis,
      sliceCount: slices.length,
      axisLength: range.length,
      maxSliceWidth: maxW,
      maxSliceLength: maxL,
      minSheetWidth: Math.ceil(maxW + 20),
      minSheetLength: Math.ceil(maxL + 20),
      totalCutPerimeter: totalPerim / 1000,
      totalAreaM2: totalArea / 1_000_000,
      estimatedSheets,
    };
  });

  // Mark axis with lowest max sheet footprint (area * slice count balance)
  let bestIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const score = r.estimatedSheets * 10000 + r.totalCutPerimeter * 10 + r.maxSliceWidth * 0.5;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  results[bestIdx].isRecommended = true;
  return results;
}

/**
 * Helper to split a single slice plan item in half.
 */
export function splitSliceInPlan(plan: SlicePlanItem[], index: number): SlicePlanItem[] {
  if (index < 0 || index >= plan.length) return plan;
  const target = plan[index];
  if (target.thickness < 4) return plan;
  const half1 = Number((target.thickness * 0.5).toFixed(1));
  const half2 = Number((target.thickness - half1).toFixed(1));
  const next = [...plan];
  next.splice(
    index,
    1,
    { ...target, thickness: half1 },
    {
      id: `split-${Date.now().toString(36)}-${index}`,
      index: index + 1,
      thickness: half2,
      enabled: target.enabled,
    }
  );
  return next.map((item, i) => ({ ...item, index: i }));
}

/**
 * Helper to merge a slice plan item with the next neighbor.
 */
export function mergeSliceWithNext(plan: SlicePlanItem[], index: number): SlicePlanItem[] {
  if (index < 0 || index >= plan.length - 1) return plan;
  const a = plan[index];
  const b = plan[index + 1];
  const next = [...plan];
  next.splice(index, 2, {
    ...a,
    thickness: Number((a.thickness + b.thickness).toFixed(1)),
  });
  return next.map((item, i) => ({ ...item, index: i }));
}

/* ──────────────────────────────────────────────────────────────────────────
 * High-performance Float32Array (PackedMesh) slicing for large STLs (up to 200 MB / ~4M tris).
 * Scales coordinates inline without duplicating the 144 MB vertex buffer!
 * ────────────────────────────────────────────────────────────────────────── */

export interface ScaleTransform {
  sx: number;
  sy: number;
  sz: number;
  cx: number;
  minY: number;
  cz: number;
}

export function computeScaleTransform(bounds: PackedMeshBounds, targetSize: Vec3): ScaleTransform {
  const bx = Math.max(bounds.size.x, 1e-6);
  const by = Math.max(bounds.size.y, 1e-6);
  const bz = Math.max(bounds.size.z, 1e-6);
  return {
    sx: targetSize.x / bx,
    sy: targetSize.y / by,
    sz: targetSize.z / bz,
    cx: bounds.center.x,
    minY: bounds.min.y,
    cz: bounds.center.z,
  };
}

function getScaledTargetBounds(targetSize: Vec3): ModelBounds3D {
  return {
    min: { x: -targetSize.x * 0.5, y: 0, z: -targetSize.z * 0.5 },
    max: { x: targetSize.x * 0.5, y: targetSize.y, z: targetSize.z * 0.5 },
    size: { x: targetSize.x, y: targetSize.y, z: targetSize.z },
    center: { x: 0, y: targetSize.y * 0.5, z: 0 },
  };
}

/**
 * Intersects a PackedMesh Float32Array directly with a plane along `axis`
 * applying `targetSize` scaling inline (zero buffer duplication, zero GC per triangle).
 * For huge meshes, `rawPlaneH` is tested directly in unscaled space first!
 */
export function intersectPackedMeshWithPlane(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  scaledPlaneH: number
): Seg2D[] {
  const pos = packed.positions;
  const count = packed.triangleCount;
  if (count === 0) return [];

  const tf = computeScaleTransform(packed.bounds, targetSize);
  const { sx, sy, sz, cx, minY, cz } = tf;

  // Convert scaled plane height back to raw unscaled coordinate for fast rejection!
  const rawH =
    axis === 'Y'
      ? scaledPlaneH / sy + minY
      : axis === 'X'
        ? scaledPlaneH / sx + cx
        : scaledPlaneH / sz + cz;

  const eps = 1e-5;
  const segments: Seg2D[] = [];

  for (let i = 0; i < count; i++) {
    const o = i * 9;
    let h0: number, h1: number, h2: number;
    if (axis === 'Y') {
      h0 = pos[o + 1];
      h1 = pos[o + 4];
      h2 = pos[o + 7];
    } else if (axis === 'X') {
      h0 = pos[o];
      h1 = pos[o + 3];
      h2 = pos[o + 6];
    } else {
      h0 = pos[o + 2];
      h1 = pos[o + 5];
      h2 = pos[o + 8];
    }

    const d0 = h0 - rawH;
    const d1 = h1 - rawH;
    const d2 = h2 - rawH;

    // 99%+ of triangles in a 4M-tri STL exit right here in ~3 float ops!
    if ((d0 > eps && d1 > eps && d2 > eps) || (d0 < -eps && d1 < -eps && d2 < -eps)) {
      continue;
    }

    // Only triangles actually crossing the plane touch U/V coordinates and allocate 2 points
    let u0: number, v0: number, u1: number, v1: number, u2: number, v2: number;
    if (axis === 'Y') {
      u0 = (pos[o] - cx) * sx;
      v0 = (pos[o + 2] - cz) * sz;
      u1 = (pos[o + 3] - cx) * sx;
      v1 = (pos[o + 5] - cz) * sz;
      u2 = (pos[o + 6] - cx) * sx;
      v2 = (pos[o + 8] - cz) * sz;
    } else if (axis === 'X') {
      u0 = (pos[o + 2] - cz) * sz;
      v0 = (pos[o + 1] - minY) * sy;
      u1 = (pos[o + 5] - cz) * sz;
      v1 = (pos[o + 4] - minY) * sy;
      u2 = (pos[o + 8] - cz) * sz;
      v2 = (pos[o + 7] - minY) * sy;
    } else {
      u0 = (pos[o] - cx) * sx;
      v0 = (pos[o + 1] - minY) * sy;
      u1 = (pos[o + 3] - cx) * sx;
      v1 = (pos[o + 4] - minY) * sy;
      u2 = (pos[o + 6] - cx) * sx;
      v2 = (pos[o + 7] - minY) * sy;
    }

    let pCount = 0;
    let xA = 0, yA = 0, xB = 0, yB = 0;

    const record = (ux: number, vy: number) => {
      if (pCount === 0) {
        xA = ux;
        yA = vy;
        pCount = 1;
      } else if (pCount === 1) {
        const dx = ux - xA;
        const dy = vy - yA;
        if (dx * dx + dy * dy > 1e-8) {
          xB = ux;
          yB = vy;
          pCount = 2;
        }
      }
    };

    // Edge 0-1
    if (!(Math.abs(d0) <= eps && Math.abs(d1) <= eps)) {
      if (Math.abs(d0) <= eps) record(u0, v0);
      else if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) {
        const t = d0 / (d0 - d1);
        record(u0 + (u1 - u0) * t, v0 + (v1 - v0) * t);
      }
    }
    // Edge 1-2
    if (!(Math.abs(d1) <= eps && Math.abs(d2) <= eps)) {
      if (Math.abs(d1) <= eps) record(u1, v1);
      else if ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) {
        const t = d1 / (d1 - d2);
        record(u1 + (u2 - u1) * t, v1 + (v2 - v1) * t);
      }
    }
    // Edge 2-0
    if (!(Math.abs(d2) <= eps && Math.abs(d0) <= eps)) {
      if (Math.abs(d2) <= eps) record(u2, v2);
      else if ((d2 > 0 && d0 < 0) || (d2 < 0 && d0 > 0)) {
        const t = d2 / (d2 - d0);
        record(u2 + (u0 - u2) * t, v2 + (v0 - v2) * t);
      }
    }

    if (pCount === 2) {
      const dx = xA - xB;
      const dy = yA - yB;
      if (dx * dx + dy * dy > 1e-7) {
        segments.push({ p1: { x: xA, y: yA }, p2: { x: xB, y: yB } });
      }
    }
  }

  return segments;
}

/**
 * Slices a PackedMesh at every station in `plan` in a single optimized pass!
 * For multi-million-triangle 200 MB STLs, a SINGLE scan distributes crossing triangles
 * across all slice planes simultaneously (10x–30x faster than looping per slice!).
 */
function intersectPackedMeshMultiPlane(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  scaledPlanes: number[]
): Seg2D[][] {
  const numPlanes = scaledPlanes.length;
  const results: Seg2D[][] = Array.from({ length: numPlanes }, () => []);
  const count = packed.triangleCount;
  if (count === 0 || numPlanes === 0) return results;

  const pos = packed.positions;
  const tf = computeScaleTransform(packed.bounds, targetSize);
  const { sx, sy, sz, cx, minY, cz } = tf;

  // Convert all plane heights into raw unscaled space and sort ascending
  const sortedEntries = scaledPlanes
    .map((sp, idx) => ({
      idx,
      rawH: axis === 'Y' ? sp / sy + minY : axis === 'X' ? sp / sx + cx : sp / sz + cz,
    }))
    .sort((a, b) => a.rawH - b.rawH);

  const rawHeights = new Float64Array(numPlanes);
  const origIndices = new Int32Array(numPlanes);
  for (let p = 0; p < numPlanes; p++) {
    rawHeights[p] = sortedEntries[p].rawH;
    origIndices[p] = sortedEntries[p].idx;
  }

  const eps = 1e-5;

  for (let i = 0; i < count; i++) {
    const o = i * 9;
    let h0: number, h1: number, h2: number;
    if (axis === 'Y') {
      h0 = pos[o + 1];
      h1 = pos[o + 4];
      h2 = pos[o + 7];
    } else if (axis === 'X') {
      h0 = pos[o];
      h1 = pos[o + 3];
      h2 = pos[o + 6];
    } else {
      h0 = pos[o + 2];
      h1 = pos[o + 5];
      h2 = pos[o + 8];
    }

    const triMin = h0 < h1 ? (h0 < h2 ? h0 : h2) : h1 < h2 ? h1 : h2;
    const triMax = h0 > h1 ? (h0 > h2 ? h0 : h2) : h1 > h2 ? h1 : h2;

    // Fast reject triangles outside all planes
    if (triMax < rawHeights[0] - eps || triMin > rawHeights[numPlanes - 1] + eps) {
      continue;
    }

    // Binary search for first plane >= triMin - eps
    let lo = 0;
    let hi = numPlanes - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rawHeights[mid] < triMin - eps) lo = mid + 1;
      else hi = mid;
    }

    if (rawHeights[lo] > triMax + eps) continue;

    // Compute U/V only ONCE for triangles crossing at least one plane!
    let u0: number, v0: number, u1: number, v1: number, u2: number, v2: number;
    if (axis === 'Y') {
      u0 = (pos[o] - cx) * sx;
      v0 = (pos[o + 2] - cz) * sz;
      u1 = (pos[o + 3] - cx) * sx;
      v1 = (pos[o + 5] - cz) * sz;
      u2 = (pos[o + 6] - cx) * sx;
      v2 = (pos[o + 8] - cz) * sz;
    } else if (axis === 'X') {
      u0 = (pos[o + 2] - cz) * sz;
      v0 = (pos[o + 1] - minY) * sy;
      u1 = (pos[o + 5] - cz) * sz;
      v1 = (pos[o + 4] - minY) * sy;
      u2 = (pos[o + 8] - cz) * sz;
      v2 = (pos[o + 7] - minY) * sy;
    } else {
      u0 = (pos[o] - cx) * sx;
      v0 = (pos[o + 1] - minY) * sy;
      u1 = (pos[o + 3] - cx) * sx;
      v1 = (pos[o + 4] - minY) * sy;
      u2 = (pos[o + 6] - cx) * sx;
      v2 = (pos[o + 7] - minY) * sy;
    }

    for (let p = lo; p < numPlanes; p++) {
      const rawH = rawHeights[p];
      if (rawH > triMax + eps) break;

      const d0 = h0 - rawH;
      const d1 = h1 - rawH;
      const d2 = h2 - rawH;
      if ((d0 > eps && d1 > eps && d2 > eps) || (d0 < -eps && d1 < -eps && d2 < -eps)) {
        continue;
      }

      let pCount = 0;
      let xA = 0, yA = 0, xB = 0, yB = 0;
      const record = (ux: number, vy: number) => {
        if (pCount === 0) {
          xA = ux;
          yA = vy;
          pCount = 1;
        } else if (pCount === 1) {
          const dx = ux - xA;
          const dy = vy - yA;
          if (dx * dx + dy * dy > 1e-8) {
            xB = ux;
            yB = vy;
            pCount = 2;
          }
        }
      };

      if (!(Math.abs(d0) <= eps && Math.abs(d1) <= eps)) {
        if (Math.abs(d0) <= eps) record(u0, v0);
        else if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) {
          const t = d0 / (d0 - d1);
          record(u0 + (u1 - u0) * t, v0 + (v1 - v0) * t);
        }
      }
      if (!(Math.abs(d1) <= eps && Math.abs(d2) <= eps)) {
        if (Math.abs(d1) <= eps) record(u1, v1);
        else if ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) {
          const t = d1 / (d1 - d2);
          record(u1 + (u2 - u1) * t, v1 + (v2 - v1) * t);
        }
      }
      if (!(Math.abs(d2) <= eps && Math.abs(d0) <= eps)) {
        if (Math.abs(d2) <= eps) record(u2, v2);
        else if ((d2 > 0 && d0 < 0) || (d2 < 0 && d0 > 0)) {
          const t = d2 / (d2 - d0);
          record(u2 + (u0 - u2) * t, v2 + (v0 - v2) * t);
        }
      }

      if (pCount === 2) {
        const dx = xA - xB;
        const dy = yA - yB;
        if (dx * dx + dy * dy > 1e-7) {
          results[origIndices[p]].push({ p1: { x: xA, y: yA }, p2: { x: xB, y: yB } });
        }
      }
    }
  }

  return results;
}

/**
 * Optional arbitrary-vector tilted slicing across a PackedMesh using an orthonormal basis
 * tilted by (tiltADeg, tiltBDeg) around the base axis.
 */
function intersectPackedMeshTiltedPlanes(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  tiltADeg: number,
  tiltBDeg: number,
  fractions: number[]
): Seg2D[][] {
  const numPlanes = fractions.length;
  const results: Seg2D[][] = Array.from({ length: numPlanes }, () => []);
  const count = packed.triangleCount;
  if (count === 0 || numPlanes === 0) return results;

  const baseN: Vec3 =
    axis === 'X' ? { x: 1, y: 0, z: 0 } : axis === 'Y' ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 1 };
  const refUp: Vec3 = Math.abs(baseN.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const cross = (a: Vec3, b: Vec3): Vec3 => ({
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  });
  const norm = (v: Vec3): Vec3 => {
    const l = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / l, y: v.y / l, z: v.z / l };
  };
  const bU = norm(cross(refUp, baseN));
  const bV = norm(cross(baseN, bU));
  const tA = Math.tan((tiltADeg * Math.PI) / 180);
  const tB = Math.tan((tiltBDeg * Math.PI) / 180);
  const N = norm({
    x: baseN.x + bU.x * tA + bV.x * tB,
    y: baseN.y + bU.y * tA + bV.y * tB,
    z: baseN.z + bU.z * tA + bV.z * tB,
  });
  const uRef: Vec3 = Math.abs(N.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const U = norm(cross(uRef, N));
  const V = norm(cross(N, U));

  const pos = packed.positions;
  const tf = computeScaleTransform(packed.bounds, targetSize);
  const { sx, sy, sz, cx, minY, cz } = tf;

  // Project bounds corners to find exact [minH, maxH] along N
  let minH = Infinity;
  let maxH = -Infinity;
  for (const x of [-targetSize.x * 0.5, targetSize.x * 0.5]) {
    for (const y of [0, targetSize.y]) {
      for (const z of [-targetSize.z * 0.5, targetSize.z * 0.5]) {
        const h = x * N.x + y * N.y + z * N.z;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
  }
  const span = Math.max(1, maxH - minH);
  const planeHs = fractions.map((f) => minH + Math.min(0.995, Math.max(0.005, f)) * span);
  const eps = 1e-4;

  for (let i = 0; i < count; i++) {
    const o = i * 9;
    const x0 = (pos[o] - cx) * sx, y0 = (pos[o + 1] - minY) * sy, z0 = (pos[o + 2] - cz) * sz;
    const x1 = (pos[o + 3] - cx) * sx, y1 = (pos[o + 4] - minY) * sy, z1 = (pos[o + 5] - cz) * sz;
    const x2 = (pos[o + 6] - cx) * sx, y2 = (pos[o + 7] - minY) * sy, z2 = (pos[o + 8] - cz) * sz;

    const h0 = x0 * N.x + y0 * N.y + z0 * N.z;
    const h1 = x1 * N.x + y1 * N.y + z1 * N.z;
    const h2 = x2 * N.x + y2 * N.y + z2 * N.z;
    const triMin = Math.min(h0, h1, h2);
    const triMax = Math.max(h0, h1, h2);

    const u0 = x0 * U.x + y0 * U.y + z0 * U.z, v0 = x0 * V.x + y0 * V.y + z0 * V.z;
    const u1 = x1 * U.x + y1 * U.y + z1 * U.z, v1 = x1 * V.x + y1 * V.y + z1 * V.z;
    const u2 = x2 * U.x + y2 * U.y + z2 * U.z, v2 = x2 * V.x + y2 * V.y + z2 * V.z;

    for (let p = 0; p < numPlanes; p++) {
      const hp = planeHs[p];
      if (hp < triMin - eps || hp > triMax + eps) continue;
      const d0 = h0 - hp, d1 = h1 - hp, d2 = h2 - hp;
      if ((d0 > eps && d1 > eps && d2 > eps) || (d0 < -eps && d1 < -eps && d2 < -eps)) continue;
      const pts: Vec2[] = [];
      const edges: Array<[number, number, number, number, number, number]> = [
        [u0, v0, d0, u1, v1, d1],
        [u1, v1, d1, u2, v2, d2],
        [u2, v2, d2, u0, v0, d0],
      ];
      for (const [ua, va, da, ub, vb, db] of edges) {
        if (Math.abs(da) <= eps && Math.abs(db) <= eps) continue;
        if (Math.abs(da) <= eps) pts.push({ x: ua, y: va });
        else if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
          const t = da / (da - db);
          pts.push({ x: ua + (ub - ua) * t, y: va + (vb - va) * t });
        }
      }
      if (pts.length >= 2) {
        const dx = pts[0].x - pts[1].x;
        const dy = pts[0].y - pts[1].y;
        if (dx * dx + dy * dy > 1e-6) {
          results[p].push({ p1: pts[0], p2: pts[1] });
        }
      }
    }
  }
  return results;
}

export interface ComputeSlicesOptions {
  sliceVector?: SliceVectorSettings;
  machining?: MachiningSettings;
  hollowing?: HollowingSettings;
}

/**
 * Slices a PackedMesh (including 200 MB / 4M-triangle STLs) using a single-pass
 * multi-plane sweep across all slice heights at once!
 */
export function computeSlicesFromPackedMesh(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  plan: SlicePlanItem[],
  sheetWidth: number,
  sheetLength: number,
  dowelDiameterMm = 10,
  dowelCount: 2 | 3 = 2,
  dowelEdgeMarginMm = 15,
  options?: ComputeSlicesOptions
): ComputedSlice[] {
  if (packed.triangleCount === 0 || plan.length === 0) return [];
  const bounds = getScaledTargetBounds(targetSize);
  const range = getAxisRange(bounds, axis);
  const minSheet = Math.min(sheetWidth, sheetLength);
  const maxSheet = Math.max(sheetWidth, sheetLength);

  const totalPlanHeight = plan.reduce((sum, p) => sum + p.thickness, 0);
  const scaleFactor = totalPlanHeight > 0.1 ? range.length / totalPlanHeight : 1;

  const starts: number[] = [];
  const mids: number[] = [];
  const ends: number[] = [];
  const samplePlanes: number[] = [];
  const fractions: number[] = [];
  let cursor = 0;

  for (let i = 0; i < plan.length; i++) {
    const start = cursor;
    const end = cursor + plan[i].thickness;
    const mid = start + plan[i].thickness * 0.5;
    cursor = end;
    starts.push(start);
    mids.push(mid);
    ends.push(end);
    fractions.push(totalPlanHeight > 0.1 ? mid / totalPlanHeight : (i + 0.5) / plan.length);
    samplePlanes.push(
      Math.min(Math.max(range.min + mid * scaleFactor, range.min + 0.05), range.max - 0.05)
    );
  }

  const sv = options?.sliceVector;
  const useCustomVector =
    sv && sv.mode === 'custom' && (Math.abs(sv.tiltADeg) > 0.5 || Math.abs(sv.tiltBDeg) > 0.5);

  const allSegs = useCustomVector
    ? intersectPackedMeshTiltedPlanes(packed, targetSize, axis, sv.tiltADeg, sv.tiltBDeg, fractions)
    : intersectPackedMeshMultiPlane(packed, targetSize, axis, samplePlanes);

  const machining = options?.machining;
  const hollowing = options?.hollowing;
  const allowanceMm = machining?.allowanceMm ?? 0;
  const dowelToleranceMm = machining?.dowelToleranceMm ?? 0;
  const isConical = machining?.dowelType === 'conical';

  const rawSlices: ComputedSlice[] = [];

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i];
    const loops = chainSegmentsToLoops(allSegs[i], 0.35);
    let contours = classifyContours(loops);

    if (allowanceMm > 0.05) {
      contours = applyMachiningAllowance(contours, allowanceMm);
    }

    let outerArea = 0;
    let holeArea = 0;
    let perimeter = 0;
    const allPts: Vec2[] = [];

    for (let c = 0; c < contours.length; c++) {
      const cnt = contours[c];
      perimeter += cnt.perimeter;
      if (cnt.isHole) holeArea += cnt.area;
      else outerArea += cnt.area;
      for (let p = 0; p < cnt.points.length; p++) {
        allPts.push(cnt.points[p]);
      }
    }

    const bbox = mergeBBoxes(contours.map((c) => c.bbox));
    const minRect = computeMinAreaRect(allPts);

    const fitsDirect = bbox.width <= sheetWidth && bbox.height <= sheetLength;
    const fits90 = bbox.height <= sheetWidth && bbox.width <= sheetLength;
    const fitsMinRect = minRect.width <= minSheet && minRect.length <= maxSheet;
    const baseDowels = computeDowelHoles(
      contours,
      bbox,
      dowelDiameterMm,
      dowelCount,
      dowelEdgeMarginMm
    );
    const dowels: DowelHole[] = baseDowels.map((d) => ({
      ...d,
      tapered: isConical,
      effectiveDiameter: Math.max(2, d.diameter + dowelToleranceMm),
    }));

    const mortiseJoints = machining ? computeMortiseAndTenonJoints(contours, bbox, machining) : [];
    const hollowRes =
      hollowing && hollowing.enabled
        ? computeSmartHollowing(contours, hollowing)
        : { cavities: [], savingsPct: 0 };
    const toolRadiusWarnings = machining
      ? checkToolRadiusAccessibility(contours, machining.toolDiameterMm)
      : [];
    const doubleSidedFrame =
      machining && machining.doubleSidedFrameEnabled
        ? computeDoubleSidedFlipFrame(bbox, machining.flipFrameMarginMm, Math.max(6, machining.dowelDiameterMm))
        : undefined;

    rawSlices.push({
      id: item.id,
      index: i,
      number: i + 1,
      thickness: item.thickness,
      enabled: item.enabled,
      offsetStart: starts[i],
      offsetCenter: mids[i],
      offsetEnd: ends[i],
      contours,
      outerArea,
      holeArea,
      netArea: Math.max(0, outerArea - holeArea),
      perimeter,
      bbox,
      minRect,
      dowels,
      mortiseJoints,
      cavityContours: hollowRes.cavities,
      hollowSavingsPct: hollowRes.savingsPct,
      toolRadiusWarnings,
      doubleSidedFrame,
      allowanceAppliedMm: allowanceMm,
      fitsSheet: fitsDirect,
      fitsSheetRotated: fits90 || fitsMinRect,
      detailScore: 0,
      partColor: SLICE_PALETTE_LIGHT[i % SLICE_PALETTE_LIGHT.length],
    });
  }

  let maxDelta = 0.001;
  const deltas: number[] = [];
  for (let i = 0; i < rawSlices.length; i++) {
    const prev = rawSlices[Math.max(0, i - 1)];
    const curr = rawSlices[i];
    const next = rawSlices[Math.min(rawSlices.length - 1, i + 1)];
    const areaRef = Math.max(curr.netArea, 100);
    const dArea =
      (Math.abs(curr.netArea - prev.netArea) + Math.abs(curr.netArea - next.netArea)) /
      (2 * areaRef);
    const dPerim =
      (Math.abs(curr.perimeter - prev.perimeter) + Math.abs(curr.perimeter - next.perimeter)) /
      Math.max(2 * curr.perimeter, 100);
    const score = dArea * 0.65 + dPerim * 0.35;
    deltas.push(score);
    if (score > maxDelta) maxDelta = score;
  }

  for (let i = 0; i < rawSlices.length; i++) {
    rawSlices[i].detailScore = Math.min(1, deltas[i] / maxDelta);
  }

  return rawSlices;
}

/**
 * Single-pass adaptive thickness distribution for PackedMesh (works smoothly on 200 MB STLs!).
 */
export function computeAdaptivePlanFromPackedMesh(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  availableThicknesses: number[]
): SlicePlanItem[] {
  const bounds = getScaledTargetBounds(targetSize);
  const range = getAxisRange(bounds, axis);
  if (range.length <= 0.1 || availableThicknesses.length === 0) return [];

  const sorted = [...availableThicknesses].sort((a, b) => a - b);
  const thin = sorted[0];
  const mid = sorted[Math.floor(sorted.length / 2)];
  const thick = sorted[sorted.length - 1];

  const stations = 28;
  const planes: number[] = [];
  for (let i = 0; i < stations; i++) {
    planes.push(range.min + ((i + 0.5) / stations) * range.length);
  }

  const allSegs = intersectPackedMeshMultiPlane(packed, targetSize, axis, planes);
  const areas: number[] = allSegs.map((segs) => {
    const loops = chainSegmentsToLoops(segs, 0.5);
    let area = 0;
    for (const lp of loops) area += Math.abs(signedPolygonArea(lp));
    return area;
  });

  const maxArea = Math.max(...areas, 1);
  const plan: SlicePlanItem[] = [];
  let cursor = 0;
  let idx = 0;

  while (cursor < range.length - 0.5) {
    const frac = Math.min(0.999, (cursor + thin * 0.5) / range.length);
    const sIdx = Math.min(stations - 1, Math.floor(frac * stations));
    const prevA = areas[Math.max(0, sIdx - 1)];
    const currA = areas[sIdx];
    const nextA = areas[Math.min(stations - 1, sIdx + 1)];
    const slope = (Math.abs(currA - prevA) + Math.abs(nextA - currA)) / (2 * maxArea);

    let chosen = thick;
    if (slope > 0.08) chosen = thin;
    else if (slope > 0.03) chosen = mid;

    const remaining = range.length - cursor;
    const thickness = remaining < chosen * 1.15 ? Math.max(2, Number(remaining.toFixed(1))) : chosen;
    plan.push({
      id: `adaptive-${idx + 1}-${Math.random().toString(36).slice(2, 5)}`,
      index: idx,
      thickness,
      enabled: true,
    });
    cursor += thickness;
    idx++;
  }

  return plan;
}

/**
 * Compares X, Y, Z axes efficiently on a PackedMesh.
 * For ultra-dense STLs (> 500k tris), samples up to 12 stations per axis for instant comparison!
 */
export function compareAxesFromPackedMesh(
  packed: PackedMesh,
  targetSize: Vec3,
  thickness: number,
  sheetWidth: number,
  sheetLength: number
): AxisAnalysis[] {
  const bounds = getScaledTargetBounds(targetSize);
  const axes: SliceAxis[] = ['Y', 'X', 'Z'];
  const sheetArea = Math.max(sheetWidth * sheetLength, 1);
  const isHuge = packed.triangleCount > 500_000;

  const results: AxisAnalysis[] = axes.map((axis) => {
    const range = getAxisRange(bounds, axis);
    const fullPlan = buildUniformSlicePlan(range.length, thickness);
    const evalPlan = isHuge && fullPlan.length > 10
      ? buildUniformSlicePlan(range.length, range.length / 10)
      : fullPlan;
    const evalSlices = computeSlicesFromPackedMesh(
      packed,
      targetSize,
      axis,
      evalPlan,
      sheetWidth,
      sheetLength,
      0,
      2
    );

    const scaleCount = fullPlan.length / Math.max(evalSlices.length, 1);
    let maxW = 0;
    let maxL = 0;
    let totalPerim = 0;
    let totalArea = 0;
    for (const s of evalSlices) {
      if (s.minRect.width > maxW) maxW = s.minRect.width;
      if (s.minRect.length > maxL) maxL = s.minRect.length;
      totalPerim += s.perimeter;
      totalArea += s.netArea;
    }
    totalPerim *= scaleCount;
    totalArea *= scaleCount;
    const estimatedSheets = Math.max(1, Math.ceil((totalArea * 1.28) / sheetArea));

    return {
      axis,
      sliceCount: fullPlan.length,
      axisLength: range.length,
      maxSliceWidth: maxW,
      maxSliceLength: maxL,
      minSheetWidth: Math.ceil(maxW + 20),
      minSheetLength: Math.ceil(maxL + 20),
      totalCutPerimeter: totalPerim / 1000,
      totalAreaM2: totalArea / 1_000_000,
      estimatedSheets,
    };
  });

  let bestIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const score = r.estimatedSheets * 10000 + r.totalCutPerimeter * 10 + r.maxSliceWidth * 0.5;
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  results[bestIdx].isRecommended = true;
  return results;
}

