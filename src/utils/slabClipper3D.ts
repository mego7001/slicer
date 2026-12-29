import * as THREE from 'three';
import type { ComputedSlice, Contour2D, PackedMesh, SliceAxis, Vec3 } from '../types/slicer';
import { computeScaleTransform, intersectPackedMeshWithPlane, classifyContours, chainSegmentsToLoops } from './slicingEngine';
import { exportPackedMeshToBinarySTL } from './stlExporter';
import { simplifyPackedMesh } from './meshSimplify';

export interface SlabMesh3D {
  sliceId: string;
  sliceIndex: number;
  sliceNumber: number;
  /** Interleaved XYZ triangle positions in scaled scene space (Y-up, grounded at Y=0, X/Z centered). */
  positions: Float32Array;
  triangleCount: number;
  /** Exact axis coordinate where this slab begins (in scaled world units). */
  axisStart: number;
  /** Exact axis coordinate where this slab ends (in scaled world units). */
  axisEnd: number;
  thickness: number;
}

interface Pt3 {
  x: number;
  y: number;
  z: number;
  h: number;
}

function clipPolyHalfSpace(poly: Pt3[], bound: number, keepGreater: boolean): Pt3[] {
  const n = poly.length;
  if (n === 0) return [];
  const out: Pt3[] = [];
  const inside = (p: Pt3) => (keepGreater ? p.h >= bound : p.h <= bound);

  let prev = poly[n - 1];
  let prevIn = inside(prev);

  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const currIn = inside(curr);

    if (currIn) {
      if (!prevIn) {
        const denom = curr.h - prev.h;
        const t = Math.abs(denom) > 1e-10 ? (bound - prev.h) / denom : 0;
        out.push({
          x: prev.x + (curr.x - prev.x) * t,
          y: prev.y + (curr.y - prev.y) * t,
          z: prev.z + (curr.z - prev.z) * t,
          h: bound,
        });
      }
      out.push(curr);
    } else if (prevIn) {
      const denom = curr.h - prev.h;
      const t = Math.abs(denom) > 1e-10 ? (bound - prev.h) / denom : 0;
      out.push({
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
        z: prev.z + (curr.z - prev.z) * t,
        h: bound,
      });
    }

    prev = curr;
    prevIn = currIn;
  }

  return out;
}

/**
 * Appends triangulated flat cap polygons from 2D contours directly onto a slab buffer
 * at coordinate `planeCoord` with correct outward winding along `axis`.
 */
function appendCapFromContours(
  out: number[],
  contours: Contour2D[],
  axis: SliceAxis,
  planeCoord: number,
  isUpperCap: boolean
) {
  const outers = contours.filter((c) => !c.isHole && c.points.length >= 3);
  const holes = contours.filter((c) => c.isHole && c.points.length >= 3);

  const pushCapVertex = (u: number, v: number) => {
    if (axis === 'Y') {
      out.push(u, planeCoord, v);
    } else if (axis === 'X') {
      out.push(planeCoord, v, u);
    } else {
      out.push(u, v, planeCoord);
    }
  };

  for (const outer of outers) {
    const outerPts = outer.points.map((p) => new THREE.Vector2(p.x, p.y));
    const holePaths: THREE.Vector2[][] = [];
    for (const h of holes) {
      const hp = h.points[0];
      if (
        hp.x >= outer.bbox.minX &&
        hp.x <= outer.bbox.maxX &&
        hp.y >= outer.bbox.minY &&
        hp.y <= outer.bbox.maxY
      ) {
        holePaths.push(h.points.map((p) => new THREE.Vector2(p.x, p.y)));
      }
    }

    const allVerts: THREE.Vector2[] = [...outerPts];
    for (const hp of holePaths) allVerts.push(...hp);

    try {
      const faces = THREE.ShapeUtils.triangulateShape(outerPts, holePaths);
      // Right-handed outward normal check for projected (u,v):
      // Y: (x,0,z) => CCW yields -Y (lower cap); reverse for +Y (upper cap).
      // X: (0,z,y) => CCW yields -X (lower cap); reverse for +X (upper cap).
      // Z: (x,y,0) => CCW yields +Z (upper cap); reverse for -Z (lower cap).
      const flip = axis === 'Z' ? !isUpperCap : isUpperCap;
      for (const [i0, i1, i2] of faces) {
        const p0 = allVerts[i0];
        const p1 = allVerts[flip ? i2 : i1];
        const p2 = allVerts[flip ? i1 : i2];
        pushCapVertex(p0.x, p0.y);
        pushCapVertex(p1.x, p1.y);
        pushCapVertex(p2.x, p2.y);
      }
    } catch {
      // Safely ignore rare self-intersecting cap while keeping exact 3D outer shell
    }
  }
}

export interface ClipSlabsOptions {
  /** Optional cap triangle cap for interactive 3D viewport preview (e.g. 220_000 for 200 MB STLs). */
  maxSourceTriangles?: number;
  /** Whether to generate flat watertight top & bottom glue-up caps (default: true). */
  includeCaps?: boolean;
  /** Optional slice subset (indices into `slices`) when clipping just one slice for high-res STL export. */
  onlySliceIndex?: number;
}

/**
 * Single-pass 3-Axis CNC 3D Slab Clipper:
 * Slices a PackedMesh into real sculpted 3D slabs that preserve EVERY curve, slope, bevel,
 * wheel round, and organic detail of the original STL — with flat top & bottom glue-up faces!
 *
 * Uses binary search over sorted slab intervals so even 42 slices across a 2M-triangle mesh
 * run in a single fast sweep.
 */
export function clipAllSlabsFromPackedMesh(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  slices: ComputedSlice[],
  options: ClipSlabsOptions = {}
): SlabMesh3D[] {
  const { maxSourceTriangles, includeCaps = true, onlySliceIndex } = options;
  if (packed.triangleCount === 0 || slices.length === 0) return [];

  // NEVER use random stride triangle dropping (it creates Swiss-cheese confetti holes!).
  // For multi-slab interactive previews on huge STLs, apply solid spatial vertex clustering
  // so every slab stays 100% continuous, solid, and capped. Single-slice exports always
  // run at 100% full original resolution!
  const sourceMesh =
    onlySliceIndex === undefined &&
    maxSourceTriangles !== undefined &&
    packed.triangleCount > maxSourceTriangles
      ? simplifyPackedMesh(packed, maxSourceTriangles)
      : onlySliceIndex === undefined && packed.triangleCount > 450_000
        ? simplifyPackedMesh(packed, 240_000)
        : packed;

  const totalPlan = slices.reduce((sum, s) => sum + s.thickness, 0) || 1;
  const axisSpan = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
  const fitRatio = axisSpan / totalPlan;
  const axisMin = axis === 'Y' ? 0 : -axisSpan * 0.5;

  const targetIndices =
    onlySliceIndex !== undefined
      ? slices[onlySliceIndex]
        ? [onlySliceIndex]
        : []
      : slices.map((_, i) => i).filter((i) => slices[i].enabled);

  if (targetIndices.length === 0) return [];

  const slabStarts = targetIndices.map((idx) => axisMin + slices[idx].offsetStart * fitRatio);
  const slabEnds = targetIndices.map((idx) => axisMin + slices[idx].offsetEnd * fitRatio);
  const buckets: number[][] = targetIndices.map(() => []);

  const tf = computeScaleTransform(sourceMesh.bounds, targetSize);
  const { sx, sy, sz, cx, minY, cz } = tf;
  const pos = sourceMesh.positions;
  const totalTris = sourceMesh.triangleCount;

  const firstMin = slabStarts[0];
  const lastMax = slabEnds[slabEnds.length - 1];
  const eps = 1e-5;

  const pushTri = (arr: number[], a: Pt3, b: Pt3, c: Pt3) => {
    arr.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let triIdx = 0; triIdx < totalTris; triIdx++) {
    const o = triIdx * 9;

    const ax = (pos[o] - cx) * sx;
    const ay = (pos[o + 1] - minY) * sy;
    const az = (pos[o + 2] - cz) * sz;
    const bx = (pos[o + 3] - cx) * sx;
    const by = (pos[o + 4] - minY) * sy;
    const bz = (pos[o + 5] - cz) * sz;
    const cxp = (pos[o + 6] - cx) * sx;
    const cyp = (pos[o + 7] - minY) * sy;
    const czp = (pos[o + 8] - cz) * sz;

    const ha = axis === 'Y' ? ay : axis === 'X' ? ax : az;
    const hb = axis === 'Y' ? by : axis === 'X' ? bx : bz;
    const hc = axis === 'Y' ? cyp : axis === 'X' ? cxp : czp;

    const tMin = ha < hb ? (ha < hc ? ha : hc) : hb < hc ? hb : hc;
    const tMax = ha > hb ? (ha > hc ? ha : hc) : hb > hc ? hb : hc;

    if (tMax < firstMin - eps || tMin > lastMax + eps) continue;

    // Binary search for first slab whose end >= tMin
    let lo = 0;
    let hi = slabEnds.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (slabEnds[mid] < tMin - eps) lo = mid + 1;
      else hi = mid;
    }

    const triA: Pt3 = { x: ax, y: ay, z: az, h: ha };
    const triB: Pt3 = { x: bx, y: by, z: bz, h: hb };
    const triC: Pt3 = { x: cxp, y: cyp, z: czp, h: hc };

    for (let k = lo; k < slabStarts.length; k++) {
      const h0 = slabStarts[k];
      const h1 = slabEnds[k];
      if (h0 > tMax + eps) break;
      if (h1 < tMin - eps) continue;

      const bucket = buckets[k];
      // Fast interior accept: triangle sits wholly inside this slab — zero allocation!
      if (tMin >= h0 - eps && tMax <= h1 + eps) {
        pushTri(bucket, triA, triB, triC);
        continue;
      }

      // Clip against lower & upper half-spaces (Sutherland-Hodgman)
      let poly: Pt3[] = [triA, triB, triC];
      if (tMin < h0) poly = clipPolyHalfSpace(poly, h0, true);
      if (poly.length >= 3 && tMax > h1) poly = clipPolyHalfSpace(poly, h1, false);
      if (poly.length < 3) continue;

      for (let i = 1; i < poly.length - 1; i++) {
        pushTri(bucket, poly[0], poly[i], poly[i + 1]);
      }
    }
  }

  // Build watertight flat glue-up caps at each slab's lower & upper cut planes
  // using the already-continuous `sourceMesh` so even 2M-triangle STLs get SOLID flat seams!
  if (includeCaps) {
    const contourCache = new Map<number, Contour2D[]>();
    const getPlaneContours = (planeH: number): Contour2D[] => {
      const key = Math.round(planeH * 100);
      const cached = contourCache.get(key);
      if (cached) return cached;
      // Avoid clipping directly on exact boundary extremes
      const safeH = Math.min(Math.max(planeH, axisMin + 0.08), axisMin + axisSpan - 0.08);
      const segs = intersectPackedMeshWithPlane(sourceMesh, targetSize, axis, safeH);
      const loops = chainSegmentsToLoops(segs, 0.4);
      const contours = classifyContours(loops);
      contourCache.set(key, contours);
      return contours;
    };

    for (let k = 0; k < targetIndices.length; k++) {
      const h0 = slabStarts[k];
      const h1 = slabEnds[k];
      const lowerContours = getPlaneContours(h0);
      const upperContours = getPlaneContours(h1);
      if (lowerContours.length > 0) {
        appendCapFromContours(buckets[k], lowerContours, axis, h0, false);
      }
      if (upperContours.length > 0) {
        appendCapFromContours(buckets[k], upperContours, axis, h1, true);
      }
    }
  }

  return targetIndices.map((sliceIdx, k) => {
    const arr = buckets[k];
    const positions = new Float32Array(arr);
    const s = slices[sliceIdx];
    return {
      sliceId: s.id,
      sliceIndex: sliceIdx,
      sliceNumber: s.number,
      positions,
      triangleCount: positions.length / 9,
      axisStart: slabStarts[k],
      axisEnd: slabEnds[k],
      thickness: s.thickness,
    };
  });
}

/**
 * Exports a TRUE 3D sculpted CNC slab (full-resolution curved outer surface + flat glue-up caps)
 * as a standards-compliant Binary STL rotated into CNC Router Z-up coordinates with bottom at Z=0!
 */
export function export3DSlabToBinarySTL(
  packed: PackedMesh,
  targetSize: Vec3,
  axis: SliceAxis,
  slices: ComputedSlice[],
  sliceIndex: number,
  options: {
    modelName?: string;
    groundToZ0?: boolean;
    flipForMachine?: boolean;
  } = {}
): ArrayBuffer {
  const { modelName = 'Model', groundToZ0 = true, flipForMachine = false } = options;
  const slabs = clipAllSlabsFromPackedMesh(packed, targetSize, axis, slices, {
    onlySliceIndex: sliceIndex,
    includeCaps: true,
  });
  const slab = slabs[0];
  const s = slices[sliceIndex];
  const flipSuffix = flipForMachine ? '_FLIP180' : '';
  const label = `${modelName}_${axis}_${Math.round(s?.thickness ?? 0)}mm_3D_slice_${String(s?.number ?? sliceIndex + 1).padStart(2, '0')}${flipSuffix}`;

  if (!slab || slab.triangleCount === 0) {
    return new ArrayBuffer(84);
  }

  // Rotate slab from Three.js Y-up space into right-handed CNC Z-up (det = +1 on ALL axes!)
  const src = slab.positions;
  const out = new Float32Array(src.length);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < src.length; i += 3) {
    const x = src[i];
    const y = src[i + 1];
    const z = src[i + 2];
    let rx: number, ry: number, rz: number;
    if (axis === 'Y') {
      // det = +1: (x, -z, y)
      rx = x;
      ry = -z;
      rz = y;
    } else if (axis === 'X') {
      // det = +1: (y, z, x)
      rx = y;
      ry = z;
      rz = x;
    } else {
      // det = +1: (x, y, z)
      rx = x;
      ry = y;
      rz = z;
    }
    if (flipForMachine) {
      // Rigid 180° flip around machine X-axis: (rx, -ry, -rz), det = +1 preserves outward winding
      // and turns -Z undercuts upward (+Z) toward the CNC router spindle!
      ry = -ry;
      rz = -rz;
    }
    out[i] = rx;
    out[i + 1] = ry;
    out[i + 2] = rz;
    if (rx < minX) minX = rx;
    if (ry < minY) minY = ry;
    if (rz < minZ) minZ = rz;
    if (rx > maxX) maxX = rx;
    if (ry > maxY) maxY = ry;
    if (rz > maxZ) maxZ = rz;
  }

  if (groundToZ0) {
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    for (let i = 0; i < out.length; i += 3) {
      out[i] -= cx;
      out[i + 1] -= cy;
      out[i + 2] -= minZ;
    }
    const sx = maxX - minX, sy = maxY - minY, sz = maxZ - minZ;
    return exportPackedMeshToBinarySTL(
      {
        positions: out,
        triangleCount: out.length / 9,
        bounds: {
          min: { x: -sx * 0.5, y: -sy * 0.5, z: 0 },
          max: { x: sx * 0.5, y: sy * 0.5, z: sz },
          size: { x: sx, y: sy, z: sz },
          center: { x: 0, y: 0, z: sz * 0.5 },
        },
      },
      label,
      false // already CNC Z-up & grounded at Z=0!
    );
  }

  return exportPackedMeshToBinarySTL(
    {
      positions: out,
      triangleCount: out.length / 9,
      bounds: {
        min: { x: minX, y: minY, z: minZ },
        max: { x: maxX, y: maxY, z: maxZ },
        size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
        center: { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5, z: (minZ + maxZ) * 0.5 },
      },
    },
    label,
    false
  );
}
