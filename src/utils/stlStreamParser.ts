import type { PackedMesh } from '../types/slicer';

export const MAX_STL_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB
const CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per streaming slice

export interface ParseSTLProgress {
  stage: 'reading' | 'indexing' | 'done';
  percent: number; // 0..100
  trianglesParsed: number;
  totalTrianglesEstimate: number;
  bytesRead: number;
  totalBytes: number;
}

export interface ParseSTLOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ParseSTLProgress) => void;
  /** Rotate from CAD Z-up to Three.js Y-up (default: true). */
  convertZUpToYUp?: boolean;
  maxBytes?: number;
}

export class StlUploadError extends Error {
  code: 'TOO_LARGE' | 'INVALID_FORMAT' | 'EMPTY_MESH' | 'ABORTED';
  constructor(code: StlUploadError['code'], message: string) {
    super(message);
    this.name = 'StlUploadError';
    this.code = code;
  }
}

/** Yields briefly to the browser event loop so the UI stays responsive during huge parses. */
function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new StlUploadError('ABORTED', 'Upload cancelled');
  }
}

/**
 * Reliably detects whether an STL is binary even when its 80-byte header starts with "solid".
 * Binary STL size is ALWAYS exactly `84 + triangleCount * 50`.
 */
export function isBinarySTL(headerBytes: Uint8Array, totalBytes: number): { binary: boolean; triangleCount: number } {
  if (totalBytes < 84 || headerBytes.byteLength < 84) {
    return { binary: false, triangleCount: 0 };
  }
  const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const count = view.getUint32(80, true);
  const expectedSize = 84 + count * 50;
  if (count > 0 && expectedSize === totalBytes) {
    return { binary: true, triangleCount: count };
  }
  // Check if header contains NUL bytes — guaranteed binary
  let hasNull = false;
  for (let i = 0; i < Math.min(80, headerBytes.length); i++) {
    if (headerBytes[i] === 0) {
      hasNull = true;
      break;
    }
  }
  if (hasNull) {
    const approx = Math.floor((totalBytes - 84) / 50);
    return { binary: true, triangleCount: Math.max(0, Math.min(count > 0 ? count : approx, approx)) };
  }
  // Check trimmed/BOM-stripped ASCII header for STL keywords ("solid" / "facet" / "vertex")
  const headerText = String.fromCharCode(...headerBytes)
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (headerText.startsWith('solid') && !headerText.includes('\0')) {
    // Only trust ASCII "solid" if triangle count does NOT match a plausible binary STL payload
    if (count > 0 && expectedSize <= totalBytes && totalBytes - expectedSize <= 512) {
      return { binary: true, triangleCount: count };
    }
    return { binary: false, triangleCount: 0 };
  }
  // Fallback: treat as binary if triangle count fits plausibly within file size (handles trailing CAD metadata)
  const approx = Math.floor((totalBytes - 84) / 50);
  if (count > 0 && expectedSize <= totalBytes && totalBytes - expectedSize <= 4096) {
    return { binary: true, triangleCount: Math.min(count, approx) };
  }
  if (approx > 0 && Math.abs(expectedSize - totalBytes) <= 50) {
    return { binary: true, triangleCount: Math.min(count, approx) };
  }
  return { binary: false, triangleCount: 0 };
}

/**
 * Computes exact bounding box of a PackedMesh Float32Array (positions only, zero allocations).
 */
export function computePackedBounds(positions: Float32Array, triangleCount: number) {
  if (triangleCount === 0) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
      size: { x: 0, y: 0, z: 0 },
      center: { x: 0, y: 0, z: 0 },
    };
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const len = triangleCount * 9;
  for (let i = 0; i < len; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
    center: { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5, z: (minZ + maxZ) * 0.5 },
  };
}

/**
 * Parses a binary STL from a Blob/File in streaming chunks (never duplicates the 200 MB raw buffer).
 */
async function parseBinarySTLFromBlob(
  blob: Blob,
  triangleCount: number,
  options: ParseSTLOptions
): Promise<PackedMesh> {
  const { signal, onProgress, convertZUpToYUp = true } = options;
  const totalBytes = blob.size;
  const maxSafeTris = Math.floor((totalBytes - 84) / 50);
  const safeCount = Math.min(triangleCount, maxSafeTris);
  if (safeCount <= 0) {
    throw new StlUploadError('EMPTY_MESH', 'STL file contains no triangles');
  }

  // Allocate ONE compact Float32Array (e.g., 144 MB max for a 200 MB STL — 10x smaller than JS objects!)
  const positions = new Float32Array(safeCount * 9);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  // Read chunks aligned to 50-byte triangle records starting at byte 84
  const trisPerChunk = Math.max(1000, Math.floor(CHUNK_BYTES / 50));
  let triOffset = 0;

  while (triOffset < safeCount) {
    throwIfAborted(signal);
    const batchTris = Math.min(trisPerChunk, safeCount - triOffset);
    const byteStart = 84 + triOffset * 50;
    const byteEnd = byteStart + batchTris * 50;

    const sliceBuf = await blob.slice(byteStart, byteEnd).arrayBuffer();
    const view = new DataView(sliceBuf);
    let outIdx = triOffset * 9;

    for (let i = 0; i < batchTris; i++) {
      const rec = i * 50 + 12; // skip 12-byte normal vector
      // Vertex 1, 2, 3
      for (let v = 0; v < 3; v++) {
        const vo = rec + v * 12;
        const rx = view.getFloat32(vo, true);
        const ry = view.getFloat32(vo + 4, true);
        const rz = view.getFloat32(vo + 8, true);

        // CAD Z-up -> Three.js Y-up: rotateX(-90°) => (x, z, -y)
        const rawX = Number.isFinite(rx) ? rx : 0;
        const rawY = Number.isFinite(ry) ? ry : 0;
        const rawZ = Number.isFinite(rz) ? rz : 0;
        const x = rawX;
        const y = convertZUpToYUp ? rawZ : rawY;
        const z = convertZUpToYUp ? -rawY : rawZ;

        positions[outIdx++] = x;
        positions[outIdx++] = y;
        positions[outIdx++] = z;

        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
    }

    triOffset += batchTris;
    const bytesRead = Math.min(totalBytes, 84 + triOffset * 50);
    onProgress?.({
      stage: 'reading',
      percent: Math.min(92, Math.round((triOffset / safeCount) * 92)),
      trianglesParsed: triOffset,
      totalTrianglesEstimate: safeCount,
      bytesRead,
      totalBytes,
    });

    if (triOffset < safeCount) {
      await yieldToMain();
    }
  }

  // Center X/Z at 0 and ground bottom at Y=0 in place
  throwIfAborted(signal);
  onProgress?.({
    stage: 'indexing',
    percent: 96,
    trianglesParsed: safeCount,
    totalTrianglesEstimate: safeCount,
    bytesRead: totalBytes,
    totalBytes,
  });
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const len = safeCount * 9;
  for (let i = 0; i < len; i += 3) {
    positions[i] -= cx;
    positions[i + 1] -= minY;
    positions[i + 2] -= cz;
  }

  onProgress?.({
    stage: 'done',
    percent: 100,
    trianglesParsed: safeCount,
    totalTrianglesEstimate: safeCount,
    bytesRead: totalBytes,
    totalBytes,
  });

  return {
    positions,
    triangleCount: safeCount,
    bounds: {
      min: { x: -(maxX - minX) * 0.5, y: 0, z: -(maxZ - minZ) * 0.5 },
      max: { x: (maxX - minX) * 0.5, y: maxY - minY, z: (maxZ - minZ) * 0.5 },
      size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
      center: { x: 0, y: (maxY - minY) * 0.5, z: 0 },
    },
    fileSizeBytes: totalBytes,
    format: 'binary',
  };
}

/**
 * Streams and parses ASCII STL files up to 200 MB using chunked TextDecoder
 * and growable Float32Array chunks (no giant single string allocation!).
 */
async function parseAsciiSTLFromBlob(blob: Blob, options: ParseSTLOptions): Promise<PackedMesh> {
  const { signal, onProgress, convertZUpToYUp = true } = options;
  const totalBytes = blob.size;
  const decoder = new TextDecoder('utf-8');
  const vertexRegex = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/gi;

  // Estimate capacity conservatively (~210 bytes per ASCII STL triangle)
  let capacityFloats = Math.max(9 * 1024, Math.ceil(totalBytes / 210) * 9);
  let positions = new Float32Array(capacityFloats);
  let floatCount = 0;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  let offset = 0;
  let leftover = '';
  const totalTrisEst = Math.max(1, Math.floor(totalBytes / 220));

  while (offset < totalBytes) {
    throwIfAborted(signal);
    const end = Math.min(totalBytes, offset + CHUNK_BYTES);
    const buf = await blob.slice(offset, end).arrayBuffer();
    const text = leftover + decoder.decode(buf, { stream: end < totalBytes });
    const lastNewline = end < totalBytes ? text.lastIndexOf('\n') : text.length;
    const processable = lastNewline >= 0 ? text.slice(0, lastNewline) : text;
    leftover = lastNewline >= 0 ? text.slice(lastNewline + 1) : '';

    vertexRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = vertexRegex.exec(processable)) !== null) {
      if (floatCount + 3 > positions.length) {
        capacityFloats = Math.ceil(capacityFloats * 1.5);
        const grown = new Float32Array(capacityFloats);
        grown.set(positions);
        positions = grown;
      }
      const rx = parseFloat(m[1]);
      const ry = parseFloat(m[2]);
      const rz = parseFloat(m[3]);

      const x = Number.isFinite(rx) ? rx : 0;
      const y = Number.isFinite(convertZUpToYUp ? rz : ry) ? (convertZUpToYUp ? rz : ry) : 0;
      const z = Number.isFinite(convertZUpToYUp ? -ry : rz) ? (convertZUpToYUp ? -ry : rz) : 0;

      positions[floatCount++] = x;
      positions[floatCount++] = y;
      positions[floatCount++] = z;

      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }

    offset = end;
    onProgress?.({
      stage: 'reading',
      percent: Math.min(92, Math.round((offset / totalBytes) * 92)),
      trianglesParsed: Math.floor(floatCount / 9),
      totalTrianglesEstimate: totalTrisEst,
      bytesRead: offset,
      totalBytes,
    });

    if (offset < totalBytes) {
      await yieldToMain();
    }
  }

  const triangleCount = Math.floor(floatCount / 9);
  if (triangleCount === 0) {
    throw new StlUploadError('EMPTY_MESH', 'ASCII STL contains no valid triangles');
  }

  // Trim exact typed array & center/ground
  const exact = positions.slice(0, triangleCount * 9);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  for (let i = 0; i < exact.length; i += 3) {
    exact[i] -= cx;
    exact[i + 1] -= minY;
    exact[i + 2] -= cz;
  }

  onProgress?.({
    stage: 'done',
    percent: 100,
    trianglesParsed: triangleCount,
    totalTrianglesEstimate: triangleCount,
    bytesRead: totalBytes,
    totalBytes,
  });

  return {
    positions: exact,
    triangleCount,
    bounds: {
      min: { x: -(maxX - minX) * 0.5, y: 0, z: -(maxZ - minZ) * 0.5 },
      max: { x: (maxX - minX) * 0.5, y: maxY - minY, z: (maxZ - minZ) * 0.5 },
      size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
      center: { x: 0, y: (maxY - minY) * 0.5, z: 0 },
    },
    fileSizeBytes: totalBytes,
    format: 'ascii',
  };
}

/**
 * Main entry point: parses any STL File/Blob up to 200 MB into a compact PackedMesh.
 * Auto-detects Binary vs ASCII and streams in 8 MB chunks to prevent browser OOM crashes.
 */
export async function parseSTLBlob(
  blob: Blob,
  options: ParseSTLOptions = {}
): Promise<PackedMesh> {
  const maxBytes = options.maxBytes ?? MAX_STL_UPLOAD_BYTES;
  if (blob.size > maxBytes) {
    const mb = (blob.size / (1024 * 1024)).toFixed(1);
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new StlUploadError('TOO_LARGE', `File size ${mb} MB exceeds ${limitMb} MB limit`);
  }
  if (blob.size < 15) {
    throw new StlUploadError('INVALID_FORMAT', 'STL file is too small or empty');
  }

  const headerSlice = await blob.slice(0, Math.min(84, blob.size)).arrayBuffer();
  const headerBytes = new Uint8Array(headerSlice);
  const { binary, triangleCount } = isBinarySTL(headerBytes, blob.size);

  if (binary) {
    return parseBinarySTLFromBlob(blob, triangleCount, options);
  }
  return parseAsciiSTLFromBlob(blob, options);
}
