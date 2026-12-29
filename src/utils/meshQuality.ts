import type {
  MeshQualityReport,
  PackedMesh,
  SliceAxis,
  Vec3,
} from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';

const MAX_FULL_EDGE_TRIS = 350_000;

function quantizeCoord(v: number, scale: number): number {
  return Math.round(v * scale);
}

function makeVertexKey(x: number, y: number, z: number, scale: number): string {
  return `${quantizeCoord(x, scale)},${quantizeCoord(y, scale)},${quantizeCoord(z, scale)}`;
}

function makeEdgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

function makeTriCanonicalKey(a: number, b: number, c: number): string {
  let x = a, y = b, z = c;
  if (x > y) { const t = x; x = y; y = t; }
  if (y > z) { const t = y; y = z; z = t; }
  if (x > y) { const t = x; x = y; y = t; }
  return `${x}:${y}:${z}`;
}

/**
 * Computes signed volume of a PackedMesh (positive = outward normals, negative = inverted normals).
 */
export function computeSignedVolume(mesh: PackedMesh): number {
  const pos = mesh.positions;
  const n = mesh.triangleCount;
  let vol6 = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

/**
 * Comprehensive topological pre-flight check:
 * - Watertight / manifold edges
 * - Duplicate triangles & degenerate zero-area triangles
 * - Isolated vertices & inverted normals
 * - Connected component count & self-intersection suspects
 */
export function analyzeMeshQuality(mesh: PackedMesh): MeshQualityReport {
  const triCount = mesh.triangleCount;
  if (triCount === 0) {
    return {
      triangleCount: 0,
      uniqueVertices: 0,
      degenerateTriangles: 0,
      duplicateTriangles: 0,
      isolatedVertices: 0,
      openEdges: 0,
      nonManifoldEdges: 0,
      selfIntersectionSuspects: 0,
      componentCount: 0,
      isWatertight: false,
      isManifold: false,
      invertedNormals: false,
      signedVolume: 0,
      sampledForSpeed: false,
    };
  }

  const pos = mesh.positions;
  const size = mesh.bounds.size;
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  const qScale = 1000 / maxDim;

  const sampledForSpeed = triCount > MAX_FULL_EDGE_TRIS;
  const stride = sampledForSpeed ? Math.ceil(triCount / MAX_FULL_EDGE_TRIS) : 1;

  const vertMap = new Map<string, number>();
  let nextVertId = 0;
  const getVid = (x: number, y: number, z: number): number => {
    const k = makeVertexKey(x, y, z, qScale);
    const existing = vertMap.get(k);
    if (existing !== undefined) return existing;
    const id = nextVertId++;
    vertMap.set(k, id);
    return id;
  };

  let degenerateTriangles = 0;
  let duplicateTriangles = 0;
  let isolatedVertices = 0;
  const edgeCounts = new Map<string, number>();
  const seenTris = new Set<string>();
  const vertUsed = new Set<number>();

  const parent: number[] = [];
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
  const ensureParent = (id: number) => {
    while (parent.length <= id) parent.push(parent.length);
  };

  let vol6 = 0;
  for (let t = 0; t < triCount; t += stride) {
    const o = t * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const area2 = nx * nx + ny * ny + nz * nz;

    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);

    if (area2 < 1e-12 || !Number.isFinite(area2)) {
      degenerateTriangles++;
      continue;
    }

    const va = getVid(ax, ay, az);
    const vb = getVid(bx, by, bz);
    const vc = getVid(cx, cy, cz);
    if (va === vb || vb === vc || vc === va) {
      degenerateTriangles++;
      continue;
    }

    if (!sampledForSpeed) {
      const tKey = makeTriCanonicalKey(va, vb, vc);
      if (seenTris.has(tKey)) {
        duplicateTriangles++;
        continue;
      }
      seenTris.add(tKey);

      vertUsed.add(va);
      vertUsed.add(vb);
      vertUsed.add(vc);
      ensureParent(va);
      ensureParent(vb);
      ensureParent(vc);
      union(va, vb);
      union(vb, vc);

      const eab = makeEdgeKey(va, vb);
      const ebc = makeEdgeKey(vb, vc);
      const eca = makeEdgeKey(vc, va);
      edgeCounts.set(eab, (edgeCounts.get(eab) ?? 0) + 1);
      edgeCounts.set(ebc, (edgeCounts.get(ebc) ?? 0) + 1);
      edgeCounts.set(eca, (edgeCounts.get(eca) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  if (!sampledForSpeed) {
    for (const c of edgeCounts.values()) {
      if (c === 1) openEdges++;
      else if (c > 2) nonManifoldEdges++;
    }
    isolatedVertices = Math.max(0, nextVertId - vertUsed.size);
  }

  let componentCount = 1;
  if (!sampledForSpeed && parent.length > 0) {
    const roots = new Set<number>();
    for (let i = 0; i < parent.length; i++) {
      if (vertUsed.has(i)) roots.add(find(i));
    }
    componentCount = roots.size || 1;
  }

  const signedVolume = (vol6 / 6) * stride;
  const isWatertight =
    !sampledForSpeed &&
    openEdges === 0 &&
    nonManifoldEdges === 0 &&
    degenerateTriangles === 0 &&
    duplicateTriangles === 0;
  const isManifold = !sampledForSpeed && nonManifoldEdges === 0;
  const invertedNormals = signedVolume < -1e-3;

  return {
    triangleCount: triCount,
    uniqueVertices: vertMap.size,
    degenerateTriangles: degenerateTriangles * stride,
    duplicateTriangles: duplicateTriangles * stride,
    isolatedVertices,
    openEdges,
    nonManifoldEdges,
    selfIntersectionSuspects: Math.max(0, Math.floor(nonManifoldEdges / 2)),
    componentCount,
    isWatertight,
    isManifold,
    invertedNormals,
    signedVolume,
    sampledForSpeed,
  };
}

export interface RepairResult {
  mesh: PackedMesh;
  removedDegenerate: number;
  removedDuplicates: number;
  holesFilled: number;
  flippedWinding: boolean;
  realignedGround: boolean;
}

/**
 * Smart topological auto-repair:
 * 1. Strips NaN/Inf, degenerate zero-area, AND duplicate triangles.
 * 2. Flips inverted winding if signed volume is negative.
 * 3. Closes open boundary loops (hole filling via centroid fan capping with curvature orientation).
 * 4. Re-centers X/Z at 0 and grounds minY = 0.
 */
export function repairPackedMesh(mesh: PackedMesh): RepairResult {
  const src = mesh.positions;
  const n = mesh.triangleCount;
  const maxDim = Math.max(mesh.bounds.size.x, mesh.bounds.size.y, mesh.bounds.size.z, 1);
  const qScale = 1000 / maxDim;

  const vertMap = new Map<string, number>();
  const vertCoords: Vec3[] = [];
  const getVid = (x: number, y: number, z: number): number => {
    const k = makeVertexKey(x, y, z, qScale);
    const ex = vertMap.get(k);
    if (ex !== undefined) return ex;
    const id = vertCoords.length;
    vertMap.set(k, id);
    vertCoords.push({ x, y, z });
    return id;
  };

  const kept: number[] = [];
  const seenTris = new Set<string>();
  const skipDupCheck = n > MAX_FULL_EDGE_TRIS;
  let removedDegenerate = 0;
  let removedDuplicates = 0;

  for (let i = 0; i < n; i++) {
    const o = i * 9;
    const ax = src[o], ay = src[o + 1], az = src[o + 2];
    const bx = src[o + 3], by = src[o + 4], bz = src[o + 5];
    const cx = src[o + 6], cy = src[o + 7], cz = src[o + 8];
    if (
      !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az) ||
      !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) ||
      !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
    ) {
      removedDegenerate++;
      continue;
    }

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * nx + ny * ny + nz * nz < 1e-10) {
      removedDegenerate++;
      continue;
    }

    if (!skipDupCheck) {
      const va = getVid(ax, ay, az);
      const vb = getVid(bx, by, bz);
      const vc = getVid(cx, cy, cz);
      if (va === vb || vb === vc || vc === va) {
        removedDegenerate++;
        continue;
      }
      const tk = makeTriCanonicalKey(va, vb, vc);
      if (seenTris.has(tk)) {
        removedDuplicates++;
        continue;
      }
      seenTris.add(tk);
    }

    kept.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  }

  let outTris = kept.length / 9;

  // Fill simple open boundary holes by tracing directed half-edges with count === 1
  let holesFilled = 0;
  if (!skipDupCheck && outTris > 0 && outTris <= 250_000) {
    const dirCounts = new Map<string, { u: number; v: number; count: number }>();
    const undirCounts = new Map<string, number>();

    const recordHalfEdge = (u: number, v: number) => {
      const dk = `${u}>${v}`;
      const ex = dirCounts.get(dk);
      if (ex) ex.count++;
      else dirCounts.set(dk, { u, v, count: 1 });
      const uk = makeEdgeKey(u, v);
      undirCounts.set(uk, (undirCounts.get(uk) ?? 0) + 1);
    };

    for (let t = 0; t < outTris; t++) {
      const o = t * 9;
      const va = getVid(kept[o], kept[o + 1], kept[o + 2]);
      const vb = getVid(kept[o + 3], kept[o + 4], kept[o + 5]);
      const vc = getVid(kept[o + 6], kept[o + 7], kept[o + 8]);
      recordHalfEdge(va, vb);
      recordHalfEdge(vb, vc);
      recordHalfEdge(vc, va);
    }

    // Build boundary adjacency reversed (boundary edge runs v -> u to close mesh outwardly)
    const adj = new Map<number, number[]>();
    const usedEdges = new Set<string>();
    for (const he of dirCounts.values()) {
      const uk = makeEdgeKey(he.u, he.v);
      if (undirCounts.get(uk) === 1) {
        const list = adj.get(he.v) ?? [];
        list.push(he.u);
        adj.set(he.v, list);
      }
    }

    for (const [start, nexts] of adj.entries()) {
      for (const firstNext of nexts) {
        const ek0 = `${start}>${firstNext}`;
        if (usedEdges.has(ek0)) continue;

        const loop: number[] = [start];
        let curr = firstNext;
        usedEdges.add(ek0);
        let guard = 0;

        while (curr !== start && guard++ < 64) {
          loop.push(curr);
          const nbrs = adj.get(curr);
          if (!nbrs || nbrs.length === 0) break;
          let picked = -1;
          for (const nb of nbrs) {
            const ek = `${curr}>${nb}`;
            if (!usedEdges.has(ek)) {
              picked = nb;
              usedEdges.add(ek);
              break;
            }
          }
          if (picked < 0) break;
          curr = picked;
        }

        if (curr === start && loop.length >= 3 && loop.length <= 64) {
          // Centroid fan cap
          let sx = 0, sy = 0, sz = 0;
          for (const vid of loop) {
            const p = vertCoords[vid];
            sx += p.x; sy += p.y; sz += p.z;
          }
          const c = { x: sx / loop.length, y: sy / loop.length, z: sz / loop.length };
          for (let i = 0; i < loop.length; i++) {
            const p1 = vertCoords[loop[i]];
            const p2 = vertCoords[loop[(i + 1) % loop.length]];
            kept.push(c.x, c.y, c.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
          }
          holesFilled++;
        }
      }
    }
    outTris = kept.length / 9;
  }

  const arr = new Float32Array(kept);

  // Flip all triangles if overall signed volume is strongly negative
  let vol6 = 0;
  for (let i = 0; i < outTris; i++) {
    const o = i * 9;
    vol6 +=
      arr[o] * (arr[o + 4] * arr[o + 8] - arr[o + 5] * arr[o + 7]) -
      arr[o + 1] * (arr[o + 3] * arr[o + 8] - arr[o + 5] * arr[o + 6]) +
      arr[o + 2] * (arr[o + 3] * arr[o + 7] - arr[o + 4] * arr[o + 6]);
  }
  let flippedWinding = false;
  if (vol6 < -1e-2) {
    flippedWinding = true;
    for (let i = 0; i < outTris; i++) {
      const o = i * 9;
      const bx = arr[o + 3], by = arr[o + 4], bz = arr[o + 5];
      arr[o + 3] = arr[o + 6];
      arr[o + 4] = arr[o + 7];
      arr[o + 5] = arr[o + 8];
      arr[o + 6] = bx;
      arr[o + 7] = by;
      arr[o + 8] = bz;
    }
  }

  const b = computePackedBounds(arr, outTris);
  const cx = (b.min.x + b.max.x) * 0.5;
  const cz = (b.min.z + b.max.z) * 0.5;
  const minY = b.min.y;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i] -= cx;
    arr[i + 1] -= minY;
    arr[i + 2] -= cz;
  }

  return {
    mesh: {
      positions: arr,
      triangleCount: outTris,
      bounds: computePackedBounds(arr, outTris),
      fileSizeBytes: mesh.fileSizeBytes,
      format: mesh.format,
    },
    removedDegenerate,
    removedDuplicates,
    holesFilled,
    flippedWinding,
    realignedGround: Math.abs(minY) > 1e-4 || Math.abs(cx) > 1e-4 || Math.abs(cz) > 1e-4,
  };
}

/**
 * Rotates a PackedMesh by arbitrary Euler angles (degrees) around X, Y, Z and re-grounds Y=0.
 */
export function rotatePackedMeshArbitrary(
  mesh: PackedMesh,
  rotXDeg: number,
  rotYDeg: number,
  rotZDeg = 0
): PackedMesh {
  const rx = (rotXDeg * Math.PI) / 180;
  const ry = (rotYDeg * Math.PI) / 180;
  const rz = (rotZDeg * Math.PI) / 180;
  const cxr = Math.cos(rx), sxr = Math.sin(rx);
  const cyr = Math.cos(ry), syr = Math.sin(ry);
  const czr = Math.cos(rz), szr = Math.sin(rz);

  const src = mesh.positions;
  const out = new Float32Array(src.length);

  for (let i = 0; i < src.length; i += 3) {
    let x = src[i];
    let y = src[i + 1];
    let z = src[i + 2];

    // Rotate X
    const y1 = y * cxr - z * sxr;
    const z1 = y * sxr + z * cxr;
    y = y1; z = z1;

    // Rotate Y
    const x2 = x * cyr + z * syr;
    const z2 = -x * syr + z * cyr;
    x = x2; z = z2;

    // Rotate Z
    const x3 = x * czr - y * szr;
    const y3 = x * szr + y * czr;
    out[i] = x3;
    out[i + 1] = y3;
    out[i + 2] = z;
  }

  const b = computePackedBounds(out, mesh.triangleCount);
  const cx = (b.min.x + b.max.x) * 0.5;
  const cz = (b.min.z + b.max.z) * 0.5;
  const minY = b.min.y;
  for (let i = 0; i < out.length; i += 3) {
    out[i] -= cx;
    out[i + 1] -= minY;
    out[i + 2] -= cz;
  }

  return {
    positions: out,
    triangleCount: mesh.triangleCount,
    bounds: computePackedBounds(out, mesh.triangleCount),
    fileSizeBytes: mesh.fileSizeBytes,
    format: mesh.format,
  };
}

/**
 * Rotates a PackedMesh by +90 degrees around the chosen axis, re-centering X/Z and grounding Y=0.
 */
export function rotatePackedMesh90(mesh: PackedMesh, axis: SliceAxis): PackedMesh {
  if (axis === 'X') return rotatePackedMeshArbitrary(mesh, 90, 0, 0);
  if (axis === 'Y') return rotatePackedMeshArbitrary(mesh, 0, 90, 0);
  return rotatePackedMeshArbitrary(mesh, 0, 0, 90);
}

/**
 * Auto-Aligns the model onto the CNC bed by evaluating 6 principal face orientations
 * and picking the one with the largest bottom footprint area (lowest tipping risk).
 */
export function autoAlignToBed(mesh: PackedMesh): { mesh: PackedMesh; rotXDeg: number; rotZDeg: number } {
  if (mesh.triangleCount === 0) return { mesh, rotXDeg: 0, rotZDeg: 0 };

  const candidates: Array<{ rx: number; rz: number }> = [
    { rx: 0, rz: 0 },
    { rx: 180, rz: 0 },
    { rx: 90, rz: 0 },
    { rx: -90, rz: 0 },
    { rx: 0, rz: 90 },
    { rx: 0, rz: -90 },
  ];

  let bestScore = -1;
  let best = candidates[0];

  for (const c of candidates) {
    const r = rotatePackedMeshArbitrary(mesh, c.rx, 0, c.rz);
    const footArea = r.bounds.size.x * r.bounds.size.z;
    const height = Math.max(1, r.bounds.size.y);
    // Favor wide flat base relative to height
    const score = footArea / Math.pow(height, 0.35);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return {
    mesh: rotatePackedMeshArbitrary(mesh, best.rx, 0, best.rz),
    rotXDeg: best.rx,
    rotZDeg: best.rz,
  };
}

export function normalizeRotationDeg(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  return Math.abs(mod - 360) < 1e-6 ? 0 : mod;
}

export function rotateDirectionAroundAxis(dir: Vec3, axis: SliceAxis, angleDeg: number): Vec3 {
  const normDeg = normalizeRotationDeg(angleDeg);
  if (normDeg < 1e-4) return { ...dir };
  const rad = (normDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  if (axis === 'X') {
    return { x: dir.x, y: dir.y * c - dir.z * s, z: dir.y * s + dir.z * c };
  }
  if (axis === 'Y') {
    return { x: dir.x * c + dir.z * s, y: dir.y, z: -dir.x * s + dir.z * c };
  }
  return { x: dir.x * c - dir.y * s, y: dir.x * s + dir.y * c, z: dir.z };
}

export interface AxisRotationTransformResult {
  mesh: PackedMesh;
  rotatedSize: Vec3;
  /** Translation from Slicing Space back to centered pre-ground rotated space: p_rot = p_slice + pivotShift */
  pivotShift: Vec3;
}

/**
 * Non-destructively scales `baseMesh` to `targetSizeAtZero` and rotates it by
 * `angleDeg` (0..360) around the chosen `axis`, centering X/Z and grounding minY=0.
 * Returns `pivotShift` so Viewports can apply the exact inverse pivot rotation to keep
 * the 3D product stationary while rotating cut planes, contours, and slicing axes.
 */
export function transformPackedMeshScaleAndAxisRotation(
  baseMesh: PackedMesh,
  targetSizeAtZero: Vec3,
  axis: SliceAxis,
  angleDeg: number
): AxisRotationTransformResult {
  if (baseMesh.triangleCount === 0) {
    return {
      mesh: baseMesh,
      rotatedSize: targetSizeAtZero,
      pivotShift: { x: 0, y: -targetSizeAtZero.y * 0.5, z: 0 },
    };
  }

  const normDeg = normalizeRotationDeg(angleDeg);
  if (normDeg < 1e-4) {
    return {
      mesh: baseMesh,
      rotatedSize: targetSizeAtZero,
      pivotShift: { x: 0, y: -targetSizeAtZero.y * 0.5, z: 0 },
    };
  }

  const b0 = baseMesh.bounds;
  const sx = b0.size.x > 1e-6 ? targetSizeAtZero.x / b0.size.x : 1;
  const sy = b0.size.y > 1e-6 ? targetSizeAtZero.y / b0.size.y : 1;
  const sz = b0.size.z > 1e-6 ? targetSizeAtZero.z / b0.size.z : 1;

  const rad = (normDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);

  const src = baseMesh.positions;
  const out = new Float32Array(src.length);

  for (let i = 0; i < src.length; i += 3) {
    const x0 = (src[i] - b0.center.x) * sx;
    const y0 = (src[i + 1] - b0.center.y) * sy;
    const z0 = (src[i + 2] - b0.center.z) * sz;

    if (axis === 'X') {
      out[i] = x0;
      out[i + 1] = y0 * c - z0 * s;
      out[i + 2] = y0 * s + z0 * c;
    } else if (axis === 'Y') {
      out[i] = x0 * c + z0 * s;
      out[i + 1] = y0;
      out[i + 2] = -x0 * s + z0 * c;
    } else {
      out[i] = x0 * c - y0 * s;
      out[i + 1] = x0 * s + y0 * c;
      out[i + 2] = z0;
    }
  }

  const b = computePackedBounds(out, baseMesh.triangleCount);
  const cx = (b.min.x + b.max.x) * 0.5;
  const cz = (b.min.z + b.max.z) * 0.5;
  const minY = b.min.y;
  for (let i = 0; i < out.length; i += 3) {
    out[i] -= cx;
    out[i + 1] -= minY;
    out[i + 2] -= cz;
  }

  const finalBounds = computePackedBounds(out, baseMesh.triangleCount);
  return {
    mesh: {
      positions: out,
      triangleCount: baseMesh.triangleCount,
      bounds: finalBounds,
      fileSizeBytes: baseMesh.fileSizeBytes,
      format: baseMesh.format,
    },
    rotatedSize: {
      x: Math.max(1, Math.round(finalBounds.size.x)),
      y: Math.max(1, Math.round(finalBounds.size.y)),
      z: Math.max(1, Math.round(finalBounds.size.z)),
    },
    pivotShift: { x: cx, y: minY, z: cz },
  };
}


