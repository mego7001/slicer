import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PackedMesh, Triangle } from '../types/slicer';
import { extractTrianglesFromGroup } from './proceduralModels';
import {
  computePackedBounds,
  MAX_STL_UPLOAD_BYTES,
  parseSTLBlob,
  StlUploadError,
  type ParseSTLProgress,
} from './stlStreamParser';
import { simplifyPackedMesh } from './meshSimplify';
import { computeSmoothVertexNormals } from './meshSmooth';

export { MAX_STL_UPLOAD_BYTES, StlUploadError };
export type { ParseSTLProgress };

export const MAX_DISPLAY_TRIANGLES = 260_000;

export interface LoadedMeshResult {
  name: string;
  group: THREE.Group;
  packedMesh: PackedMesh;
  previewPackedMesh: PackedMesh;
  defaultSizeMm: { x: number; y: number; z: number };
  fileSizeBytes: number;
  isDecimatedPreview: boolean;
}

/**
 * Converts an array of Triangle objects into a compact Float32Array PackedMesh.
 */
export function trianglesToPackedMesh(triangles: Triangle[]): PackedMesh {
  const count = triangles.length;
  const positions = new Float32Array(count * 9);
  let idx = 0;
  for (let i = 0; i < count; i++) {
    const t = triangles[i];
    positions[idx++] = t.a.x;
    positions[idx++] = t.a.y;
    positions[idx++] = t.a.z;
    positions[idx++] = t.b.x;
    positions[idx++] = t.b.y;
    positions[idx++] = t.b.z;
    positions[idx++] = t.c.x;
    positions[idx++] = t.c.y;
    positions[idx++] = t.c.z;
  }
  return {
    positions,
    triangleCount: count,
    bounds: computePackedBounds(positions, count),
    format: 'procedural',
  };
}

export interface BuildDisplayGroupOptions {
  smoothCreaseDeg?: number;
}

/**
 * Builds a solid, continuous Three.js BufferGeometry display mesh from a PackedMesh.
 * For massive STLs (e.g. 200 MB / 4M triangles), applies Rossignac-Borrel spatial
 * vertex clustering so WebGL renders a **100% solid, hole-free** surface while
 * CNC slicing and STL exports remain 100% full-resolution on the original Float32Array!
 */
export function buildDisplayGroupFromPackedMesh(
  packed: PackedMesh,
  name: string,
  options: BuildDisplayGroupOptions = {}
): { group: THREE.Group; isDecimated: boolean; previewMesh: PackedMesh } {
  const isDecimated = packed.triangleCount > MAX_DISPLAY_TRIANGLES;
  const previewMesh = isDecimated ? simplifyPackedMesh(packed, MAX_DISPLAY_TRIANGLES) : packed;
  // Clone positions slice so Three.js disposal never corrupts the cached PackedMesh
  const drawPositions = previewMesh.positions.slice();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(drawPositions, 3));
  if (options.smoothCreaseDeg && options.smoothCreaseDeg > 0) {
    const smoothNormals = computeSmoothVertexNormals(drawPositions, options.smoothCreaseDeg);
    geom.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
  } else {
    geom.computeVertexNormals();
  }
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    color: 0x1f6f62,
    roughness: options.smoothCreaseDeg ? 0.44 : 0.52,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = name;
  const group = new THREE.Group();
  group.name = name;
  group.add(mesh);

  return { group, isDecimated, previewMesh };
}

export interface LoadFileOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ParseSTLProgress) => void;
}

/**
 * Loads an uploaded STL (streaming up to 200 MB!), OBJ, GLB, or GLTF file locally
 * in the browser and returns a lightweight display group + full-resolution PackedMesh.
 */
export async function loadUploaded3DFile(
  file: File,
  options: LoadFileOptions = {}
): Promise<LoadedMeshResult> {
  if (file.size > MAX_STL_UPLOAD_BYTES) {
    throw new StlUploadError(
      'TOO_LARGE',
      `File size ${(file.size / (1024 * 1024)).toFixed(1)} MB exceeds 200 MB limit`
    );
  }

  const trimmedName = file.name.trim();
  const ext = trimmedName.split('.').pop()?.toLowerCase() ?? '';
  const cleanName = trimmedName.replace(/\.[^/.]+$/, '') || 'model';
  const isStlFile =
    ext === 'stl' || file.type === 'model/stl' || file.type === 'application/sla';

  if (isStlFile) {
    const packedMesh = await parseSTLBlob(file, {
      signal: options.signal,
      onProgress: options.onProgress,
      convertZUpToYUp: true,
      maxBytes: MAX_STL_UPLOAD_BYTES,
    });

    const { size } = packedMesh.bounds;
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scaleToMm = maxDim < 20 ? 600 / maxDim : maxDim > 5000 ? 1000 / maxDim : 1;
    const defaultSizeMm = {
      x: Math.max(20, Math.round(size.x * scaleToMm)),
      y: Math.max(20, Math.round(size.y * scaleToMm)),
      z: Math.max(20, Math.round(size.z * scaleToMm)),
    };

    const { group, isDecimated, previewMesh } = buildDisplayGroupFromPackedMesh(packedMesh, cleanName);

    return {
      name: cleanName,
      group,
      packedMesh,
      previewPackedMesh: previewMesh,
      defaultSizeMm,
      fileSizeBytes: file.size,
      isDecimatedPreview: isDecimated,
    };
  }

  // OBJ / GLB / GLTF
  options.onProgress?.({
    stage: 'reading',
    percent: 25,
    trianglesParsed: 0,
    totalTrianglesEstimate: 0,
    bytesRead: 0,
    totalBytes: file.size,
  });

  const buffer = await file.arrayBuffer();
  if (options.signal?.aborted) {
    throw new StlUploadError('ABORTED', 'Upload cancelled');
  }

  const wrapper = new THREE.Group();
  wrapper.name = file.name;

  const defaultMat = new THREE.MeshStandardMaterial({
    color: 0x3b6e64,
    roughness: 0.58,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

  if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer);
    const loader = new OBJLoader();
    const obj = loader.parse(text);
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.material = defaultMat.clone();
      }
    });
    wrapper.add(obj);
  } else if (ext === 'glb' || ext === 'gltf') {
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(buffer, '', resolve, reject);
    });
    gltf.scene.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => {
          m.side = THREE.DoubleSide;
        });
      }
    });
    wrapper.add(gltf.scene);
  } else {
    throw new StlUploadError('INVALID_FORMAT', `Unsupported file format: .${ext}`);
  }

  wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper);
  if (box.isEmpty()) {
    throw new StlUploadError('EMPTY_MESH', 'Empty 3D geometry');
  }
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  wrapper.position.set(-center.x, -box.min.y, -center.z);

  const root = new THREE.Group();
  root.add(wrapper);
  root.updateMatrixWorld(true);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scaleToMm = maxDim < 20 ? 600 / maxDim : maxDim > 5000 ? 1000 / maxDim : 1;
  const defaultSizeMm = {
    x: Math.max(50, Math.round(size.x * scaleToMm)),
    y: Math.max(50, Math.round(size.y * scaleToMm)),
    z: Math.max(50, Math.round(size.z * scaleToMm)),
  };

  const triangles = extractTrianglesFromGroup(root);
  const packedMesh = trianglesToPackedMesh(triangles);
  packedMesh.fileSizeBytes = file.size;

  options.onProgress?.({
    stage: 'done',
    percent: 100,
    trianglesParsed: packedMesh.triangleCount,
    totalTrianglesEstimate: packedMesh.triangleCount,
    bytesRead: file.size,
    totalBytes: file.size,
  });

  return {
    name: cleanName,
    group: root,
    packedMesh,
    previewPackedMesh: packedMesh.triangleCount > MAX_DISPLAY_TRIANGLES
      ? simplifyPackedMesh(packedMesh, MAX_DISPLAY_TRIANGLES)
      : packedMesh,
    defaultSizeMm,
    fileSizeBytes: file.size,
    isDecimatedPreview: packedMesh.triangleCount > MAX_DISPLAY_TRIANGLES,
  };
}
