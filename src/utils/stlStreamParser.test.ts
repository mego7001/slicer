import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBinarySTL,
  MAX_STL_UPLOAD_BYTES,
  parseSTLBlob,
  StlUploadError,
} from './stlStreamParser';
import {
  buildUniformSlicePlan,
  computeSlicesFromPackedMesh,
} from './slicingEngine';

/** Builds a valid binary STL Blob for an axis-aligned box. */
function makeBinarySTLBox(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  headerText = 'Maqta Binary STL Test'
): Blob {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const tris = [
    [0, 2, 1], [0, 3, 2],
    [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4],
    [2, 3, 7], [2, 7, 6],
    [0, 4, 7], [0, 7, 3],
    [1, 2, 6], [1, 6, 5],
  ];
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < Math.min(80, headerText.length); i++) {
    bytes[i] = headerText.charCodeAt(i);
  }
  const view = new DataView(buf);
  view.setUint32(80, tris.length, true);
  let off = 84;
  for (const [i0, i1, i2] of tris) {
    off += 12; // normal zeros
    for (const idx of [i0, i1, i2]) {
      view.setFloat32(off, v[idx][0], true);
      view.setFloat32(off + 4, v[idx][1], true);
      view.setFloat32(off + 8, v[idx][2], true);
      off += 12;
    }
    off += 2; // attr byte count
  }
  return new Blob([buf], { type: 'application/octet-stream' });
}

test('MAX_STL_UPLOAD_BYTES is exactly 200 MB', () => {
  assert.equal(MAX_STL_UPLOAD_BYTES, 200 * 1024 * 1024);
});

test('isBinarySTL detects binary STL even when header begins with "solid"', () => {
  const blob = makeBinarySTLBox(0, 0, 0, 100, 100, 50, 'solid tricky binary header');
  return blob.slice(0, 84).arrayBuffer().then((buf) => {
    const info = isBinarySTL(new Uint8Array(buf), blob.size);
    assert.equal(info.binary, true);
    assert.equal(info.triangleCount, 12);
  });
});

test('parseSTLBlob streams binary STL into compact grounded PackedMesh and slices accurately', async () => {
  const blob = makeBinarySTLBox(0, 0, 0, 100, 200, 80); // CAD Z-up: height = 80
  let maxProgress = 0;
  const packed = await parseSTLBlob(blob, {
    convertZUpToYUp: true,
    onProgress: (p) => {
      maxProgress = Math.max(maxProgress, p.percent);
    },
  });
  assert.equal(packed.format, 'binary');
  assert.equal(packed.triangleCount, 12);
  assert.equal(maxProgress, 100);
  // After Z-up -> Y-up: X=100, Y=80, Z=200
  assert.equal(Math.round(packed.bounds.size.x), 100);
  assert.equal(Math.round(packed.bounds.size.y), 80);
  assert.equal(Math.round(packed.bounds.size.z), 200);
  assert.equal(Math.round(packed.bounds.min.y), 0);

  // Slice using single-pass multi-plane sweep!
  const target = { x: 200, y: 120, z: 400 };
  const plan = buildUniformSlicePlan(target.y, 40);
  const slices = computeSlicesFromPackedMesh(packed, target, 'Y', plan, 600, 900, 10, 2);
  assert.equal(slices.length, 3);
  assert.ok(Math.abs(slices[0].netArea - 80000) < 500, `Expected netArea ~80000, got ${slices[0].netArea}`);
});

test('parseSTLBlob streams ASCII STL correctly', async () => {
  const ascii = `solid box
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 50 0 0
      vertex 50 50 0
    endloop
  endfacet
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 50 50 0
      vertex 0 50 0
    endloop
  endfacet
endsolid box`;
  const blob = new Blob([ascii], { type: 'text/plain' });
  const packed = await parseSTLBlob(blob, { convertZUpToYUp: false });
  assert.equal(packed.format, 'ascii');
  assert.equal(packed.triangleCount, 2);
  assert.equal(Math.round(packed.bounds.size.x), 50);
  assert.equal(Math.round(packed.bounds.size.y), 50);
});

test('parseSTLBlob rejects files exceeding maxBytes limit cleanly', async () => {
  const blob = makeBinarySTLBox(0, 0, 0, 10, 10, 10);
  await assert.rejects(
    () => parseSTLBlob(blob, { maxBytes: 100 }),
    (err: unknown) => err instanceof StlUploadError && err.code === 'TOO_LARGE'
  );
});

test('parseSTLBlob supports AbortSignal cancellation', async () => {
  const blob = makeBinarySTLBox(0, 0, 0, 10, 10, 10);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => parseSTLBlob(blob, { signal: ac.signal }),
    (err: unknown) => err instanceof StlUploadError && err.code === 'ABORTED'
  );
});

test('isBinarySTL handles binary STL with trailing metadata bytes', async () => {
  const base = await makeBinarySTLBox(0, 0, 0, 60, 40, 80, 'solid metadata footer').arrayBuffer();
  const padded = new Uint8Array(base.byteLength + 180);
  padded.set(new Uint8Array(base), 0);
  const blob = new Blob([padded]);
  const header = new Uint8Array(await blob.slice(0, 84).arrayBuffer());
  const info = isBinarySTL(header, blob.size);
  assert.equal(info.binary, true);
  assert.equal(info.triangleCount, 12);
});

test('parseSTLBlob handles ASCII STL with UTF-8 BOM and leading whitespace', async () => {
  const ascii = `\uFEFF   solid bom_box
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 30 0 0
      vertex 30 30 0
    endloop
  endfacet
endsolid bom_box`;
  const packed = await parseSTLBlob(new Blob([ascii]), { convertZUpToYUp: false });
  assert.equal(packed.format, 'ascii');
  assert.equal(packed.triangleCount, 1);
});

