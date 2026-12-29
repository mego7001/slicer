import type { PackedMesh, PackedMeshBounds, SmoothingLevel } from '../types/slicer';
import { computePackedBounds } from './stlStreamParser';
import { computeSignedVolume } from './meshQuality';

export interface SmoothMeshOptions {
  level: SmoothingLevel;
  preserveSharpEdges?: boolean;
  sharpAngleDeg?: number;
  preserveFlatBase?: boolean;
}

export interface SmoothMeshResult {
  mesh: PackedMesh;
  level: SmoothingLevel;
  subdivided: boolean;
  iterationsApplied: number;
  beforeSharpnessDeg: number;
  afterSharpnessDeg: number;
}

interface SmoothPresetConfig {
  iterations: number;
  lambda: number;
  mu: number;
  subdivideIfCoarse: boolean;
  creaseNormalDeg: number;
}

// Carefully calibrated Taubin passband weights (1/lambda + 1/mu ≈ 0.12..0.15)
// to smooth triangle facets without high-frequency overshoot or mesh collapse
const SMOOTH_PRESETS: Record<Exclude<SmoothingLevel, 'off'>, SmoothPresetConfig> = {
  light: {
    iterations: 5,
    lambda: 0.34,
    mu: -0.355,
    subdivideIfCoarse: false,
    creaseNormalDeg: 60,
  },
  medium: {
    iterations: 12,
    lambda: 0.38,
    mu: -0.398,
    subdivideIfCoarse: true,
    creaseNormalDeg: 75,
  },
  high: {
    iterations: 24,
    lambda: 0.42,
    mu: -0.442,
    subdivideIfCoarse: true,
    creaseNormalDeg: 88,
  },
};

export function getCreaseAngleForSmoothing(level: SmoothingLevel): number {
  if (level === 'off') return 28;
  return SMOOTH_PRESETS[level].creaseNormalDeg;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function computeBoundsFromPositions(positions: Float32Array): PackedMeshBounds {
  return computePackedBounds(positions, Math.floor(positions.length / 9));
}

interface WeldedData {
  vertCount: number;
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
  triV: Int32Array;
  triRawIndex: Int32Array;
  validTris: number;
}

/**
 * Welds coincident STL triangle-soup vertices into shared topological indices
 * using a zero-GC open-addressing spatial integer hash table.
 */
function weldPositionsFast(
  positions: Float32Array,
  triCount: number,
  bounds: PackedMeshBounds
): WeldedData {
  const { min, size } = bounds;
  const maxDim = Math.max(size.x, size.y, size.z, 1e-6);
  const qRes = 16384;
  const strideX = qRes + 1;
  const strideXY = strideX * strideX;
  const invStep = qRes / maxDim;

  const estVerts = Math.max(64, Math.min(triCount * 2, Math.ceil(triCount * 0.65) + 256));
  const tableCap = nextPow2(Math.min(1 << 22, Math.max(1024, Math.ceil(estVerts * 2.2))));
  const mask = tableCap - 1;
  const keys = new Float64Array(tableCap);
  keys.fill(-1);
  const ids = new Int32Array(tableCap);
  ids.fill(-1);

  let vertCap = Math.max(256, Math.min(tableCap, estVerts));
  let vertCount = 0;
  let sumX = new Float64Array(vertCap);
  let sumY = new Float64Array(vertCap);
  let sumZ = new Float64Array(vertCap);
  let cnt = new Uint32Array(vertCap);

  const ensureVertCap = (needed: number) => {
    if (needed <= vertCap) return;
    const next = Math.ceil(vertCap * 1.5);
    const nx = new Float64Array(next); nx.set(sumX); sumX = nx;
    const ny = new Float64Array(next); ny.set(sumY); sumY = ny;
    const nz = new Float64Array(next); nz.set(sumZ); sumZ = nz;
    const nc = new Uint32Array(next); nc.set(cnt); cnt = nc;
    vertCap = next;
  };

  const maxLoad = Math.floor(tableCap * 0.78);
  const getVid = (x: number, y: number, z: number): number => {
    const ix = Math.max(0, Math.min(qRes, Math.round((x - min.x) * invStep)));
    const iy = Math.max(0, Math.min(qRes, Math.round((y - min.y) * invStep)));
    const iz = Math.max(0, Math.min(qRes, Math.round((z - min.z) * invStep)));
    const key = ix + iy * strideX + iz * strideXY;

    let h = (((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) >>> 0) & mask;
    let probes = 0;
    while (probes < tableCap) {
      const k = keys[h];
      if (k === -1) {
        if (vertCount >= maxLoad) {
          const id = vertCount++;
          ensureVertCap(vertCount);
          return id;
        }
        keys[h] = key;
        const id = vertCount++;
        ensureVertCap(vertCount);
        ids[h] = id;
        return id;
      }
      if (k === key) return ids[h];
      h = (h + 1) & mask;
      probes++;
    }
    const id = vertCount++;
    ensureVertCap(vertCount);
    return id;
  };

  const triV = new Int32Array(triCount * 3);
  const triRawIndex = new Int32Array(triCount);
  let validTris = 0;

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = positions[o], ay = positions[o + 1], az = positions[o + 2];
    const bx = positions[o + 3], by = positions[o + 4], bz = positions[o + 5];
    const cx = positions[o + 6], cy = positions[o + 7], cz = positions[o + 8];
    if (
      !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az) ||
      !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) ||
      !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
    ) {
      continue;
    }

    const va = getVid(ax, ay, az);
    const vb = getVid(bx, by, bz);
    const vc = getVid(cx, cy, cz);

    sumX[va] += ax; sumY[va] += ay; sumZ[va] += az; cnt[va]++;
    sumX[vb] += bx; sumY[vb] += by; sumZ[vb] += bz; cnt[vb]++;
    sumX[vc] += cx; sumY[vc] += cy; sumZ[vc] += cz; cnt[vc]++;

    if (va === vb || vb === vc || vc === va) continue;

    const to = validTris * 3;
    triV[to] = va;
    triV[to + 1] = vb;
    triV[to + 2] = vc;
    triRawIndex[validTris] = t;
    validTris++;
  }

  const vx = new Float64Array(vertCount);
  const vy = new Float64Array(vertCount);
  const vz = new Float64Array(vertCount);
  for (let i = 0; i < vertCount; i++) {
    const c = cnt[i] || 1;
    vx[i] = sumX[i] / c;
    vy[i] = sumY[i] / c;
    vz[i] = sumZ[i] / c;
  }

  return { vertCount, vx, vy, vz, triV, triRawIndex, validTris };
}

/**
 * 1-to-4 midpoint triangle subdivision on a welded mesh so coarse low-poly STLs
 * gain genuine geometric curvature instead of remaining blocky faceted triangles.
 */
function subdividePackedMesh1To4(packed: PackedMesh): PackedMesh {
  const n = packed.triangleCount;
  if (n === 0) return packed;
  const src = packed.positions;
  const out = new Float32Array(n * 4 * 9);
  let w = 0;

  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ax = src[o], ay = src[o + 1], az = src[o + 2];
    const bx = src[o + 3], by = src[o + 4], bz = src[o + 5];
    const cx = src[o + 6], cy = src[o + 7], cz = src[o + 8];

    const abx = (ax + bx) * 0.5, aby = (ay + by) * 0.5, abz = (az + bz) * 0.5;
    const bcx = (bx + cx) * 0.5, bcy = (by + cy) * 0.5, bcz = (bz + cz) * 0.5;
    const cax = (cx + ax) * 0.5, cay = (cy + ay) * 0.5, caz = (cz + az) * 0.5;

    // 1. A, AB, CA
    out[w++] = ax; out[w++] = ay; out[w++] = az;
    out[w++] = abx; out[w++] = aby; out[w++] = abz;
    out[w++] = cax; out[w++] = cay; out[w++] = caz;

    // 2. AB, B, BC
    out[w++] = abx; out[w++] = aby; out[w++] = abz;
    out[w++] = bx; out[w++] = by; out[w++] = bz;
    out[w++] = bcx; out[w++] = bcy; out[w++] = bcz;

    // 3. CA, BC, C
    out[w++] = cax; out[w++] = cay; out[w++] = caz;
    out[w++] = bcx; out[w++] = bcy; out[w++] = bcz;
    out[w++] = cx; out[w++] = cy; out[w++] = cz;

    // 4. AB, BC, CA
    out[w++] = abx; out[w++] = aby; out[w++] = abz;
    out[w++] = bcx; out[w++] = bcy; out[w++] = bcz;
    out[w++] = cax; out[w++] = cay; out[w++] = caz;
  }

  const triCount = n * 4;
  return {
    positions: out,
    triangleCount: triCount,
    bounds: computePackedBounds(out, triCount),
    fileSizeBytes: packed.fileSizeBytes,
    format: packed.format,
  };
}

/**
 * Computes average vertex-to-face normal deviation angle (degrees) across the mesh.
 * High values (~20°-55°) indicate sharp, faceted triangles; low values indicate smooth surfaces.
 */
export function measureMeshFacetSharpness(mesh: PackedMesh): number {
  const n = mesh.triangleCount;
  if (n === 0) return 0;

  const sampleMax = 120_000;
  const pos = mesh.positions;
  const welded = weldPositionsFast(pos, Math.min(n, sampleMax), mesh.bounds);
  const { vertCount, vx, vy, vz, triV, validTris } = welded;
  if (validTris === 0 || vertCount === 0) return 0;

  const snx = new Float64Array(vertCount);
  const sny = new Float64Array(vertCount);
  const snz = new Float64Array(vertCount);
  const fnx = new Float64Array(validTris);
  const fny = new Float64Array(validTris);
  const fnz = new Float64Array(validTris);

  for (let t = 0; t < validTris; t++) {
    const to = t * 3;
    const va = triV[to], vb = triV[to + 1], vc = triV[to + 2];
    const e1x = vx[vb] - vx[va], e1y = vy[vb] - vy[va], e1z = vz[vb] - vz[va];
    const e2x = vx[vc] - vx[va], e2y = vy[vc] - vy[va], e2z = vz[vc] - vz[va];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len <= 1e-12) continue;

    snx[va] += nx; sny[va] += ny; snz[va] += nz;
    snx[vb] += nx; sny[vb] += ny; snz[vb] += nz;
    snx[vc] += nx; sny[vc] += ny; snz[vc] += nz;

    fnx[t] = nx / len;
    fny[t] = ny / len;
    fnz[t] = nz / len;
  }

  let totalAngleDeg = 0;
  let count = 0;
  const radToDeg = 180 / Math.PI;

  for (let t = 0; t < validTris; t++) {
    const ux = fnx[t], uy = fny[t], uz = fnz[t];
    if (ux === 0 && uy === 0 && uz === 0) continue;
    const to = t * 3;
    for (let c = 0; c < 3; c++) {
      const v = triV[to + c];
      const sl = Math.hypot(snx[v], sny[v], snz[v]);
      if (sl <= 1e-12) continue;
      const dot = Math.max(-1, Math.min(1, (snx[v] * ux + sny[v] * uy + snz[v] * uz) / sl));
      totalAngleDeg += Math.acos(dot) * radToDeg;
      count++;
    }
  }

  return count > 0 ? Number((totalAngleDeg / count).toFixed(2)) : 0;
}

/**
 * Taubin λ|μ Non-Shrinking Surface Smoothing with optional coarse subdivision & volume preservation:
 * Eliminates harsh STL triangle facets and sharp jagged corners so most surfaces
 * become smooth and continuous, while preserving overall model dimensions & volume.
 */
export function smoothPackedMesh(
  packed: PackedMesh,
  options: SmoothMeshOptions
): SmoothMeshResult {
  const {
    level,
    preserveSharpEdges = false,
    sharpAngleDeg = 68,
    preserveFlatBase = true,
  } = options;

  if (level === 'off' || packed.triangleCount === 0) {
    const sharpness = measureMeshFacetSharpness(packed);
    return {
      mesh: packed,
      level,
      subdivided: false,
      iterationsApplied: 0,
      beforeSharpnessDeg: sharpness,
      afterSharpnessDeg: sharpness,
    };
  }

  const preset = SMOOTH_PRESETS[level];
  const beforeSharpnessDeg = measureMeshFacetSharpness(packed);
  const rawSignedVol = computeSignedVolume(packed);

  // Subdivide coarse low-poly meshes so curves aren't starved for vertices
  let workingMesh = packed;
  let subdivided = false;
  if (preset.subdivideIfCoarse && packed.triangleCount <= 30_000) {
    workingMesh = subdividePackedMesh1To4(packed);
    subdivided = true;
    if (level === 'high' && workingMesh.triangleCount <= 32_000) {
      workingMesh = subdividePackedMesh1To4(workingMesh);
    }
  }

  const welded = weldPositionsFast(workingMesh.positions, workingMesh.triangleCount, workingMesh.bounds);
  const { vertCount, vx, vy, vz, triV, validTris } = welded;

  if (validTris === 0 || vertCount === 0) {
    return {
      mesh: packed,
      level,
      subdivided: false,
      iterationsApplied: 0,
      beforeSharpnessDeg,
      afterSharpnessDeg: beforeSharpnessDeg,
    };
  }

  // Optional crease/edge protection mask (1 = full smooth, 0.08 = crease vertex)
  const vertexWeight = new Float32Array(vertCount);
  vertexWeight.fill(1);

  if (preserveSharpEdges) {
    const cosThresh = Math.cos((sharpAngleDeg * Math.PI) / 180);
    const firstNx = new Float32Array(vertCount);
    const firstNy = new Float32Array(vertCount);
    const firstNz = new Float32Array(vertCount);
    const hasFirst = new Uint8Array(vertCount);
    const minDot = new Float32Array(vertCount);
    minDot.fill(1);

    for (let t = 0; t < validTris; t++) {
      const to = t * 3;
      const va = triV[to], vb = triV[to + 1], vc = triV[to + 2];
      const e1x = vx[vb] - vx[va], e1y = vy[vb] - vy[va], e1z = vz[vb] - vz[va];
      const e2x = vx[vc] - vx[va], e2y = vy[vc] - vy[va], e2z = vz[vc] - vz[va];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz);
      if (len <= 1e-12) continue;
      const ux = nx / len, uy = ny / len, uz = nz / len;

      for (let c = 0; c < 3; c++) {
        const v = triV[to + c];
        if (!hasFirst[v]) {
          hasFirst[v] = 1;
          firstNx[v] = ux;
          firstNy[v] = uy;
          firstNz[v] = uz;
        } else {
          const d = ux * firstNx[v] + uy * firstNy[v] + uz * firstNz[v];
          if (d < minDot[v]) minDot[v] = d;
        }
      }
    }

    for (let v = 0; v < vertCount; v++) {
      if (minDot[v] < cosThresh) {
        vertexWeight[v] = 0.08;
      }
    }
  }

  // Pin flat bottom base Y so the model stays flush on the bed
  const isBasePinned = new Uint8Array(vertCount);
  if (preserveFlatBase) {
    const baseY = workingMesh.bounds.min.y;
    const baseTol = Math.max(0.02, workingMesh.bounds.size.y * 0.004);
    for (let v = 0; v < vertCount; v++) {
      if (vy[v] <= baseY + baseTol) {
        isBasePinned[v] = 1;
      }
    }
  }

  const dx = new Float64Array(vertCount);
  const dy = new Float64Array(vertCount);
  const dz = new Float64Array(vertCount);
  const wSum = new Float32Array(vertCount);

  const runLaplacianPass = (factor: number) => {
    dx.fill(0);
    dy.fill(0);
    dz.fill(0);
    wSum.fill(0);

    for (let t = 0; t < validTris; t++) {
      const to = t * 3;
      const va = triV[to], vb = triV[to + 1], vc = triV[to + 2];

      const abx = vx[vb] - vx[va], aby = vy[vb] - vy[va], abz = vz[vb] - vz[va];
      const bcx = vx[vc] - vx[vb], bcy = vy[vc] - vy[vb], bcz = vz[vc] - vz[vb];
      const cax = vx[va] - vx[vc], cay = vy[va] - vy[vc], caz = vz[va] - vz[vc];

      dx[va] += abx - cax; dy[va] += aby - cay; dz[va] += abz - caz; wSum[va] += 2;
      dx[vb] += bcx - abx; dy[vb] += bcy - aby; dz[vb] += bcz - abz; wSum[vb] += 2;
      dx[vc] += cax - bcx; dy[vc] += cay - bcy; dz[vc] += caz - bcz; wSum[vc] += 2;
    }

    for (let v = 0; v < vertCount; v++) {
      const w = wSum[v];
      if (w <= 0) continue;
      const step = factor * vertexWeight[v] / w;
      vx[v] += dx[v] * step;
      if (!isBasePinned[v]) {
        vy[v] += dy[v] * step;
      }
      vz[v] += dz[v] * step;
    }
  };

  // Cap iterations cleanly on very massive STLs (> 500k tris) to stay snappy
  const iterations =
    workingMesh.triangleCount > 500_000 ? Math.min(preset.iterations, 8) : preset.iterations;

  for (let iter = 0; iter < iterations; iter++) {
    runLaplacianPass(preset.lambda);
    runLaplacianPass(preset.mu);
  }

  // Emit smoothed triangles back into compact Float32Array
  const outPositions = new Float32Array(validTris * 9);
  let outTris = 0;
  let w = 0;

  for (let t = 0; t < validTris; t++) {
    const to = t * 3;
    const va = triV[to], vb = triV[to + 1], vc = triV[to + 2];
    const ax = vx[va], ay = vy[va], az = vz[va];
    const bx = vx[vb], by = vy[vb], bz = vz[vb];
    const cx = vx[vc], cy = vy[vc], cz = vz[vc];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * nx + ny * ny + nz * nz <= 1e-14) continue;

    outPositions[w++] = ax; outPositions[w++] = ay; outPositions[w++] = az;
    outPositions[w++] = bx; outPositions[w++] = by; outPositions[w++] = bz;
    outPositions[w++] = cx; outPositions[w++] = cy; outPositions[w++] = cz;
    outTris++;
  }

  const trimmed = outTris === validTris ? outPositions : outPositions.slice(0, outTris * 9);

  // Desbrun volume-preserving compensation if closed mesh lost volume (e.g. coarse low-poly shape)
  let intermediateMesh: PackedMesh = {
    positions: trimmed,
    triangleCount: outTris,
    bounds: computePackedBounds(trimmed, outTris),
    fileSizeBytes: packed.fileSizeBytes,
    format: packed.format,
  };

  if (rawSignedVol > 1e-3 && outTris > 0) {
    const smoothedVol = computeSignedVolume(intermediateMesh);
    if (smoothedVol > 1e-4) {
      const volScale = Math.max(0.92, Math.min(2.4, Math.cbrt(rawSignedVol / smoothedVol)));
      if (Math.abs(volScale - 1) > 0.015) {
        const c = intermediateMesh.bounds.center;
        const baseY = intermediateMesh.bounds.min.y;
        for (let i = 0; i < trimmed.length; i += 3) {
          trimmed[i] = c.x + (trimmed[i] - c.x) * volScale;
          trimmed[i + 1] = baseY + (trimmed[i + 1] - baseY) * volScale;
          trimmed[i + 2] = c.z + (trimmed[i + 2] - c.z) * volScale;
        }
        intermediateMesh = {
          ...intermediateMesh,
          bounds: computePackedBounds(trimmed, outTris),
        };
      }
    }
  }

  // Align smoothed minY cleanly back to original base minY
  const yShift = packed.bounds.min.y - intermediateMesh.bounds.min.y;
  if (Math.abs(yShift) > 1e-5) {
    for (let i = 1; i < trimmed.length; i += 3) {
      trimmed[i] += yShift;
    }
    intermediateMesh = {
      ...intermediateMesh,
      bounds: computePackedBounds(trimmed, outTris),
    };
  }

  const afterSharpnessDeg = measureMeshFacetSharpness(intermediateMesh);

  return {
    mesh: intermediateMesh,
    level,
    subdivided,
    iterationsApplied: iterations,
    beforeSharpnessDeg,
    afterSharpnessDeg,
  };
}

/**
 * Computes crease-aware smooth vertex normals for a non-indexed triangle-soup Float32Array
 * using CSR vertex-to-triangle adjacency.
 * Only averages neighboring triangles whose dihedral angle with the current triangle is
 * within `creaseAngleDeg`, so curved walls shade seamlessly smooth while 90° structural
 * edges (e.g. flat CNC slab glue-up caps) remain razor crisp!
 */
export function computeSmoothVertexNormals(
  positions: Float32Array,
  creaseAngleDeg = 72
): Float32Array {
  const triCount = Math.floor(positions.length / 9);
  const normals = new Float32Array(positions.length);
  if (triCount === 0) return normals;

  const bounds = computeBoundsFromPositions(positions);
  const welded = weldPositionsFast(positions, triCount, bounds);
  const { vertCount, triV, triRawIndex, validTris } = welded;

  // Area-weighted normals (wnx, wny, wnz) & unit face normals (fux, fuy, fuz) for every raw triangle
  const wnx = new Float32Array(triCount);
  const wny = new Float32Array(triCount);
  const wnz = new Float32Array(triCount);
  const fux = new Float32Array(triCount);
  const fuy = new Float32Array(triCount);
  const fuz = new Float32Array(triCount);

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const e1x = positions[o + 3] - positions[o];
    const e1y = positions[o + 4] - positions[o + 1];
    const e1z = positions[o + 5] - positions[o + 2];
    const e2x = positions[o + 6] - positions[o];
    const e2y = positions[o + 7] - positions[o + 1];
    const e2z = positions[o + 8] - positions[o + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len <= 1e-12 || !Number.isFinite(len)) {
      fuy[t] = 1;
      continue;
    }
    wnx[t] = nx;
    wny[t] = ny;
    wnz[t] = nz;
    fux[t] = nx / len;
    fuy[t] = ny / len;
    fuz[t] = nz / len;
  }

  // Fill fallback flat normals first
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ux = fux[t], uy = fuy[t], uz = fuz[t];
    normals[o] = ux; normals[o + 1] = uy; normals[o + 2] = uz;
    normals[o + 3] = ux; normals[o + 4] = uy; normals[o + 5] = uz;
    normals[o + 6] = ux; normals[o + 7] = uy; normals[o + 8] = uz;
  }

  if (validTris === 0 || vertCount === 0) {
    return normals;
  }

  // Build CSR vertex -> incident valid-triangle-index map
  const vDeg = new Int32Array(vertCount);
  for (let vt = 0; vt < validTris; vt++) {
    const to = vt * 3;
    vDeg[triV[to]]++;
    vDeg[triV[to + 1]]++;
    vDeg[triV[to + 2]]++;
  }

  const vOff = new Int32Array(vertCount + 1);
  for (let v = 0; v < vertCount; v++) {
    vOff[v + 1] = vOff[v] + vDeg[v];
  }

  const vTris = new Int32Array(vOff[vertCount]);
  const vCursor = vOff.slice();
  for (let vt = 0; vt < validTris; vt++) {
    const rawT = triRawIndex[vt];
    const to = vt * 3;
    vTris[vCursor[triV[to]]++] = rawT;
    vTris[vCursor[triV[to + 1]]++] = rawT;
    vTris[vCursor[triV[to + 2]]++] = rawT;
  }

  const cosCrease = Math.cos((Math.min(175, Math.max(1, creaseAngleDeg)) * Math.PI) / 180);

  for (let vt = 0; vt < validTris; vt++) {
    const t = triRawIndex[vt];
    const ux = fux[t], uy = fuy[t], uz = fuz[t];
    const o = t * 9;
    const to = vt * 3;

    for (let c = 0; c < 3; c++) {
      const vid = triV[to + c];
      const start = vOff[vid];
      const end = vOff[vid + 1];
      let sx = 0, sy = 0, sz = 0;

      for (let idx = start; idx < end; idx++) {
        const nb = vTris[idx];
        const dot = ux * fux[nb] + uy * fuy[nb] + uz * fuz[nb];
        if (dot >= cosCrease) {
          sx += wnx[nb];
          sy += wny[nb];
          sz += wnz[nb];
        }
      }

      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-12) {
        const vo = o + c * 3;
        normals[vo] = sx / sLen;
        normals[vo + 1] = sy / sLen;
        normals[vo + 2] = sz / sLen;
      }
    }
  }

  return normals;
}
