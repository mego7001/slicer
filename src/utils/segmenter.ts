import type {
  CutSurfaceMode,
  KeyShapeType,
  PackedMesh,
  SegmentedPart,
  SliceAxis,
  Vec3,
} from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';

const PART_COLORS = [
  '#136355',
  '#C2882A',
  '#2E6B8A',
  '#9A4B3C',
  '#5A6B47',
  '#765285',
  '#B86B27',
  '#3A7CA5',
];

function vKey(x: number, y: number, z: number, scale: number): string {
  return `${Math.round(x * scale)},${Math.round(y * scale)},${Math.round(z * scale)}`;
}

/**
 * Separates disconnected shells inside a PackedMesh into independent selectable parts
 * using vertex-connectivity Union-Find.
 */
export function extractConnectedComponents(
  mesh: PackedMesh,
  baseName = 'part',
  maxComponents = 48
): SegmentedPart[] {
  const n = mesh.triangleCount;
  if (n === 0) return [];

  const pos = mesh.positions;
  const maxDim = Math.max(mesh.bounds.size.x, mesh.bounds.size.y, mesh.bounds.size.z, 1);
  const scale = 1000 / maxDim;

  const vertOwner = new Map<string, number>();
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const next = parent[x];
      parent[x] = r;
      x = next;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let t = 0; t < n; t++) {
    const o = t * 9;
    for (let v = 0; v < 3; v++) {
      const vo = o + v * 3;
      const key = vKey(pos[vo], pos[vo + 1], pos[vo + 2], scale);
      const prev = vertOwner.get(key);
      if (prev === undefined) {
        vertOwner.set(key, t);
      } else {
        union(prev, t);
      }
    }
  }

  const buckets = new Map<number, number[]>();
  for (let t = 0; t < n; t++) {
    const r = find(t);
    let list = buckets.get(r);
    if (!list) {
      list = [];
      buckets.set(r, list);
    }
    list.push(t);
  }

  // Sort largest components first
  const sorted = [...buckets.values()].sort((a, b) => b.length - a.length);
  const kept = sorted.slice(0, maxComponents);

  return kept.map((triIndices, idx) => {
    const out = new Float32Array(triIndices.length * 9);
    for (let i = 0; i < triIndices.length; i++) {
      const s = triIndices[i] * 9;
      const d = i * 9;
      for (let k = 0; k < 9; k++) out[d + k] = pos[s + k];
    }
    const bounds = computePackedBounds(out, triIndices.length);
    return {
      id: `part-${idx + 1}`,
      name: `${baseName}_part_${String(idx + 1).padStart(2, '0')}`,
      mesh: {
        positions: out,
        triangleCount: triIndices.length,
        bounds,
        format: mesh.format,
      },
      colorHex: PART_COLORS[idx % PART_COLORS.length],
      hasPeg: false,
      keyType: 'none',
      cutMode: 'plane',
      visible: true,
    };
  });
}

export interface PlaneCutParams {
  axis: SliceAxis;
  offsetPct: number; // 0.05..0.95 along model bounding box axis
  tiltADeg: number;  // -60..+60°
  tiltBDeg: number;  // -60..+60°
  cutMode?: CutSurfaceMode;
  splineAmpMm?: number;
  splineFreq?: number;
  addPeg: boolean;
  keyType?: KeyShapeType;
  keyToleranceMm?: number;
  pegDiameterMm: number;
  pegLengthMm: number;
}

export interface PlaneDefinition {
  point: Vec3;
  normal: Vec3; // unit normal pointing toward "Positive / Upper" half
  tangentU: Vec3;
  tangentV: Vec3;
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  return len > 1e-8 ? { x: v.x / len, y: v.y / len, z: v.z / len } : { x: 0, y: 1, z: 0 };
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * Computes world-space plane point, unit normal, and orthonormal tangent basis
 * from intuitive user controls (axis + % offset + two tilt angles).
 */
export function buildCutPlane(mesh: PackedMesh, params: PlaneCutParams): PlaneDefinition {
  const b = mesh.bounds;
  const pct = Math.min(0.95, Math.max(0.05, params.offsetPct));
  const point: Vec3 = {
    x: params.axis === 'X' ? b.min.x + b.size.x * pct : b.center.x,
    y: params.axis === 'Y' ? b.min.y + b.size.y * pct : b.center.y,
    z: params.axis === 'Z' ? b.min.z + b.size.z * pct : b.center.z,
  };

  let baseN: Vec3 =
    params.axis === 'X'
      ? { x: 1, y: 0, z: 0 }
      : params.axis === 'Y'
        ? { x: 0, y: 1, z: 0 }
        : { x: 0, y: 0, z: 1 };

  const refUp: Vec3 = Math.abs(baseN.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const baseU = normalizeVec3(crossVec3(refUp, baseN));
  const baseV = normalizeVec3(crossVec3(baseN, baseU));

  const aRad = (params.tiltADeg * Math.PI) / 180;
  const bRad = (params.tiltBDeg * Math.PI) / 180;

  // Tilt normal along U and V smoothly
  const normal = normalizeVec3({
    x: baseN.x + baseU.x * Math.tan(aRad) + baseV.x * Math.tan(bRad),
    y: baseN.y + baseU.y * Math.tan(aRad) + baseV.y * Math.tan(bRad),
    z: baseN.z + baseU.z * Math.tan(aRad) + baseV.z * Math.tan(bRad),
  });

  const uRef: Vec3 = Math.abs(normal.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const tangentU = normalizeVec3(crossVec3(uRef, normal));
  const tangentV = normalizeVec3(crossVec3(normal, tangentU));

  return { point, normal, tangentU, tangentV };
}

function appendTri(out: number[], a: Vec3, b: Vec3, c: Vec3) {
  out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/**
 * Generates a watertight round (cylinder) or square (chamfered prism) alignment key
 * oriented along `normal` with optional fit tolerance reduction.
 */
function appendAlignmentKey(
  out: number[],
  center: Vec3,
  normal: Vec3,
  u: Vec3,
  v: Vec3,
  diameter: number,
  height: number,
  keyType: KeyShapeType = 'round',
  toleranceMm = 0
) {
  if (keyType === 'none') return;
  const effDia = Math.max(3, diameter - Math.max(0, toleranceMm));
  const radius = effDia * 0.5;
  const topCenter: Vec3 = {
    x: center.x + normal.x * height,
    y: center.y + normal.y * height,
    z: center.z + normal.z * height,
  };
  const botRing: Vec3[] = [];
  const topRing: Vec3[] = [];

  if (keyType === 'square') {
    const corners: Array<[number, number]> = [
      [-radius, -radius],
      [radius, -radius],
      [radius, radius],
      [-radius, radius],
    ];
    for (const [cu, cv] of corners) {
      const ox = cu * u.x + cv * v.x;
      const oy = cu * u.y + cv * v.y;
      const oz = cu * u.z + cv * v.z;
      botRing.push({ x: center.x + ox, y: center.y + oy, z: center.z + oz });
      topRing.push({ x: topCenter.x + ox, y: topCenter.y + oy, z: topCenter.z + oz });
    }
  } else {
    const segs = 14;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ox = (Math.cos(a) * u.x + Math.sin(a) * v.x) * radius;
      const oy = (Math.cos(a) * u.y + Math.sin(a) * v.y) * radius;
      const oz = (Math.cos(a) * u.z + Math.sin(a) * v.z) * radius;
      botRing.push({ x: center.x + ox, y: center.y + oy, z: center.z + oz });
      topRing.push({ x: topCenter.x + ox, y: topCenter.y + oy, z: topCenter.z + oz });
    }
  }

  const segCount = botRing.length;
  for (let i = 0; i < segCount; i++) {
    const j = (i + 1) % segCount;
    appendTri(out, botRing[i], botRing[j], topRing[j]);
    appendTri(out, botRing[i], topRing[j], topRing[i]);
    appendTri(out, topCenter, topRing[i], topRing[j]);
  }
}

/**
 * Clips a PackedMesh cleanly against either a flat 3D cutting plane or a sinusoidal
 * Spline Wave interlock surface, closing both cut faces and optionally adding a
 * round or square alignment key with tolerance.
 */
export function cutPackedMeshByPlane(
  mesh: PackedMesh,
  params: PlaneCutParams,
  baseName = 'Model'
): { upper: SegmentedPart; lower: SegmentedPart; plane: PlaneDefinition; cutEdgeCount: number } {
  const plane = buildCutPlane(mesh, params);
  const { point: P, normal: N, tangentU: U, tangentV: V } = plane;
  const pos = mesh.positions;
  const n = mesh.triangleCount;
  const cutMode: CutSurfaceMode = params.cutMode ?? 'plane';
  const splineAmp = cutMode === 'spline' ? Math.max(0, params.splineAmpMm ?? 18) : 0;
  const splineFreq = cutMode === 'spline' ? Math.max(0.002, params.splineFreq ?? 0.025) : 0;
  const keyType: KeyShapeType = params.keyType ?? (params.addPeg ? 'round' : 'none');

  const upperTris: number[] = [];
  const lowerTris: number[] = [];
  const capSegments: Array<[Vec3, Vec3]> = [];

  const evalDist = (p: Vec3): number => {
    const rx = p.x - P.x;
    const ry = p.y - P.y;
    const rz = p.z - P.z;
    const baseDist = rx * N.x + ry * N.y + rz * N.z;
    if (splineAmp <= 0) return baseDist;
    const uCoord = rx * U.x + ry * U.y + rz * U.z;
    return baseDist - splineAmp * Math.sin(splineFreq * uCoord);
  };

  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const a: Vec3 = { x: pos[o], y: pos[o + 1], z: pos[o + 2] };
    const b: Vec3 = { x: pos[o + 3], y: pos[o + 4], z: pos[o + 5] };
    const c: Vec3 = { x: pos[o + 6], y: pos[o + 7], z: pos[o + 8] };

    const da = evalDist(a);
    const db = evalDist(b);
    const dc = evalDist(c);

    const verts = [a, b, c];
    const dists = [da, db, dc];

    const posVerts: Vec3[] = [];
    const negVerts: Vec3[] = [];
    const hitPts: Vec3[] = [];

    for (let i = 0; i < 3; i++) {
      const cur = verts[i];
      const nxt = verts[(i + 1) % 3];
      const d1 = dists[i];
      const d2 = dists[(i + 1) % 3];

      if (d1 >= 0) posVerts.push(cur);
      else negVerts.push(cur);

      if ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) {
        const frac = d1 / (d1 - d2);
        const inter = lerpVec(cur, nxt, frac);
        posVerts.push(inter);
        negVerts.push(inter);
        hitPts.push(inter);
      }
    }

    if (posVerts.length === 3) {
      appendTri(upperTris, posVerts[0], posVerts[1], posVerts[2]);
    } else if (posVerts.length === 4) {
      appendTri(upperTris, posVerts[0], posVerts[1], posVerts[2]);
      appendTri(upperTris, posVerts[0], posVerts[2], posVerts[3]);
    }

    if (negVerts.length === 3) {
      appendTri(lowerTris, negVerts[0], negVerts[1], negVerts[2]);
    } else if (negVerts.length === 4) {
      appendTri(lowerTris, negVerts[0], negVerts[1], negVerts[2]);
      appendTri(lowerTris, negVerts[0], negVerts[2], negVerts[3]);
    }

    if (hitPts.length === 2) {
      const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
      const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
      const fn: Vec3 = {
        x: e1y * e2z - e1z * e2y,
        y: e1z * e2x - e1x * e2z,
        z: e1x * e2y - e1y * e2x,
      };
      const seg: Vec3 = {
        x: hitPts[1].x - hitPts[0].x,
        y: hitPts[1].y - hitPts[0].y,
        z: hitPts[1].z - hitPts[0].z,
      };
      const sideCheck = dotVec3(crossVec3(fn, N), seg);
      if (sideCheck >= 0) {
        capSegments.push([hitPts[0], hitPts[1]]);
      } else {
        capSegments.push([hitPts[1], hitPts[0]]);
      }
    }
  }

  // Watertight centroid cap closure on both halves
  let capCenter: Vec3 = P;
  if (capSegments.length > 0) {
    let sx = 0, sy = 0, sz = 0;
    for (const [p0, p1] of capSegments) {
      sx += p0.x + p1.x;
      sy += p0.y + p1.y;
      sz += p0.z + p1.z;
    }
    const denom = capSegments.length * 2;
    capCenter = { x: sx / denom, y: sy / denom, z: sz / denom };

    if (cutMode === 'spline' && splineAmp > 0) {
      // Shift cap center onto the wave surface so cap triangles conform smoothly
      const cu = (capCenter.x - P.x) * U.x + (capCenter.y - P.y) * U.y + (capCenter.z - P.z) * U.z;
      const waveOff = splineAmp * Math.sin(splineFreq * cu);
      capCenter = {
        x: capCenter.x + N.x * waveOff,
        y: capCenter.y + N.y * waveOff,
        z: capCenter.z + N.z * waveOff,
      };
    }

    for (const [p0, p1] of capSegments) {
      appendTri(lowerTris, capCenter, p0, p1);
      appendTri(upperTris, capCenter, p1, p0);
    }
  }

  // Optional physical alignment key (round or square) extruded from lower half cap face along +N
  const hasKey = params.addPeg && keyType !== 'none' && capSegments.length > 0;
  if (hasKey) {
    appendAlignmentKey(
      lowerTris,
      capCenter,
      N,
      U,
      V,
      Math.max(4, params.pegDiameterMm),
      Math.max(4, params.pegLengthMm),
      keyType,
      params.keyToleranceMm ?? 0
    );
  }

  const upperArr = new Float32Array(upperTris);
  const lowerArr = new Float32Array(lowerTris);

  return {
    upper: {
      id: `cut-upper-${Date.now()}`,
      name: `${baseName}_upper`,
      mesh: {
        positions: upperArr,
        triangleCount: upperArr.length / 9,
        bounds: computePackedBounds(upperArr, upperArr.length / 9),
        format: 'procedural',
      },
      colorHex: '#2E6B8A',
      hasPeg: false,
      keyType,
      cutMode,
      visible: true,
    },
    lower: {
      id: `cut-lower-${Date.now()}`,
      name: `${baseName}_lower`,
      mesh: {
        positions: lowerArr,
        triangleCount: lowerArr.length / 9,
        bounds: computePackedBounds(lowerArr, lowerArr.length / 9),
        format: 'procedural',
      },
      colorHex: '#136355',
      hasPeg: hasKey,
      keyType,
      cutMode,
      visible: true,
    },
    plane,
    cutEdgeCount: capSegments.length,
  };
}
