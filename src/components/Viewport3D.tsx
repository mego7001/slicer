import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Box, Eye, Layers, Palette, RotateCcw, Image as ImageIcon, Square, Tag } from 'lucide-react';
import type {
  BuiltinModelId,
  ComputedSlice,
  Language,
  MaterialPreset,
  PackedMesh,
  SliceAxis,
  SliceGeometryMode,
  SliceVectorSettings,
  SmoothingLevel,
  Vec3,
  ViewMode3D,
} from '../types/slicer';
import { I18N } from '../utils/i18n';
import { disposeObject3D } from '../utils/proceduralModels';
import { computeTriangleUndercutMask } from '../utils/undercutCheck';
import { clipAllSlabsFromPackedMesh } from '../utils/slabClipper3D';
import { simplifyPackedMesh } from '../utils/meshSimplify';
import { computeSmoothVertexNormals, getCreaseAngleForSmoothing } from '../utils/meshSmooth';
import {
  normalizeRotationDeg,
  rotateDirectionAroundAxis,
} from '../utils/meshQuality';
import {
  contourPointToWorld3D,
  formatCutLineLabel,
  getSliceColorHex,
  getSliceEdgeHex,
  getVisibleCutLabelIndices,
} from '../utils/sliceColors';

interface Viewport3DProps {
  sourceGroup: THREE.Group | null;
  packedMesh?: PackedMesh;
  previewPackedMesh?: PackedMesh;
  unrotatedPreviewMesh?: PackedMesh;
  targetSize: Vec3;
  unrotatedSize?: Vec3;
  spinAxis?: SliceAxis;
  axisRotationDeg?: number;
  pivotShift?: Vec3;
  slices: ComputedSlice[];
  axis: SliceAxis;
  sliceVector?: SliceVectorSettings;
  showHeatmap?: boolean;
  onExitHeatmap?: () => void;
  materialPreset: MaterialPreset;
  selectedSliceId: string | null;
  onSelectSlice: (sliceId: string | null) => void;
  viewMode: ViewMode3D;
  onViewModeChange: (mode: ViewMode3D) => void;
  sliceGeometryMode: SliceGeometryMode;
  onSliceGeometryModeChange: (mode: SliceGeometryMode) => void;
  explodedAmount: number; // 0..1
  onExplodedChange: (val: number) => void;
  lang: Language;
  activeModelId: BuiltinModelId | 'custom';
  modelSessionKey?: string;
  framingSize?: Vec3;
  smoothLevel?: SmoothingLevel;
  uploadError?: string | null;
  onRegisterCaptureFn?: (fn: (() => string | null) | null) => void;
}

const REFERENCE_IMAGE_PATH = '/assets/aistudio/IMG-20261228-WA0005_273c30b6.jpg';

const isSoftwareGl = (() => {
  if (typeof document === 'undefined') return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
})();

function createCutLabelSprite(
  text: string,
  accentHex: string,
  isSelected: boolean,
  labelWorldHeight: number
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const fontPx = 36;
  const padX = 20;
  const dotRadius = 9;
  const dotGap = 12;
  const heightPx = 64;

  const ctx = canvas.getContext('2d');
  let textWidth = text.length * 22;
  if (ctx) {
    ctx.direction = 'ltr';
    ctx.font = `700 ${fontPx}px "Inter", "IBM Plex Sans Arabic", system-ui, sans-serif`;
    textWidth = Math.ceil(ctx.measureText(text).width);
  }
  const widthPx = Math.max(108, padX + dotRadius * 2 + dotGap + textWidth + padX);
  canvas.width = widthPx;
  canvas.height = heightPx;

  if (ctx) {
    ctx.direction = 'ltr';
    const r = 14;
    ctx.beginPath();
    ctx.roundRect(3, 3, widthPx - 6, heightPx - 6, r);
    ctx.fillStyle = isSelected ? '#FFF7E6' : 'rgba(255, 255, 255, 0.98)';
    ctx.fill();
    ctx.lineWidth = isSelected ? 5 : 3.5;
    ctx.strokeStyle = isSelected ? '#B45309' : accentHex;
    ctx.stroke();

    // Slice color swatch dot
    ctx.beginPath();
    ctx.arc(padX + dotRadius, heightPx / 2, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = accentHex;
    ctx.fill();

    // Crisp high-contrast text (LTR-safe alignment)
    ctx.font = `700 ${fontPx}px "Inter", "IBM Plex Sans Arabic", system-ui, sans-serif`;
    ctx.fillStyle = isSelected ? '#78350F' : '#0F172A';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(text, padX + dotRadius * 2 + dotGap, heightPx / 2 + 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: true,
  });

  const sprite = new THREE.Sprite(mat);
  const aspect = widthPx / heightPx;
  sprite.scale.set(labelWorldHeight * aspect, labelWorldHeight, 1);
  sprite.renderOrder = 999;
  return sprite;
}

function createPivotGroupPair(
  stationarySize: Vec3,
  slicingSize: Vec3,
  spinAxis: SliceAxis,
  angleDeg: number,
  pivotShift?: Vec3
): { outer: THREE.Group; inner: THREE.Group; resolvedShift: Vec3 } {
  const outer = new THREE.Group();
  outer.position.set(0, stationarySize.y * 0.5, 0);
  const rotRad = (normalizeRotationDeg(angleDeg) * Math.PI) / 180;
  if (spinAxis === 'X') outer.rotation.x = rotRad;
  else if (spinAxis === 'Y') outer.rotation.y = rotRad;
  else outer.rotation.z = rotRad;

  const resolvedShift = pivotShift ?? { x: 0, y: -slicingSize.y * 0.5, z: 0 };
  const inner = new THREE.Group();
  inner.position.set(resolvedShift.x, resolvedShift.y, resolvedShift.z);
  outer.add(inner);
  return { outer, inner, resolvedShift };
}

function createAxisBadgeSprite(
  axisName: SliceAxis,
  hex: string,
  isPrimarySliceAxis: boolean,
  badgeWorldHeight: number
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.beginPath();
    ctx.arc(32, 32, isPrimarySliceAxis ? 28 : 24, 0, Math.PI * 2);
    ctx.fillStyle = isPrimarySliceAxis ? hex : 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    ctx.lineWidth = isPrimarySliceAxis ? 4 : 3;
    ctx.strokeStyle = isPrimarySliceAxis ? '#FFFFFF' : hex;
    ctx.stroke();

    ctx.font = '800 32px "Inter", system-ui, sans-serif';
    ctx.fillStyle = isPrimarySliceAxis ? '#FFFFFF' : hex;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(axisName, 32, 33);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(badgeWorldHeight, badgeWorldHeight, 1);
  sprite.renderOrder = 1000;
  return sprite;
}

function createSlicingAxisGizmo(
  stationarySize: Vec3,
  activeSliceAxis: SliceAxis,
  spinAxis: SliceAxis,
  angleDeg: number,
  resolvedShift: Vec3
): THREE.Group {
  const gizmo = new THREE.Group();
  // Pivot center in slicing-space `inner` coordinates maps straight to (0, stationarySize.y * 0.5, 0)
  gizmo.position.set(-resolvedShift.x, -resolvedShift.y, -resolvedShift.z);

  const maxDim = Math.max(stationarySize.x, stationarySize.y, stationarySize.z, 80);
  const axisReach = maxDim * 0.55;
  const badgeSize = Math.max(maxDim * 0.04, 17);
  const isRotated = normalizeRotationDeg(angleDeg) >= 1e-3;

  // Rotation orbit ring perpendicular to `spinAxis` so rotation plane is visually clear
  const ringRadius = maxDim * 0.50;
  const ringPts: THREE.Vector3[] = [];
  const segs = 64;
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const c = Math.cos(t) * ringRadius;
    const s = Math.sin(t) * ringRadius;
    if (spinAxis === 'X') ringPts.push(new THREE.Vector3(0, c, s));
    else if (spinAxis === 'Y') ringPts.push(new THREE.Vector3(c, 0, s));
    else ringPts.push(new THREE.Vector3(c, s, 0));
  }
  const ringGeom = new THREE.BufferGeometry().setFromPoints(ringPts);
  const ringMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(isRotated ? '#136355' : '#64748B'),
    transparent: true,
    opacity: isRotated ? 0.55 : 0.25,
  });
  gizmo.add(new THREE.Line(ringGeom, ringMat));

  const axesMeta: Array<{ name: SliceAxis; dir: THREE.Vector3; hex: string }> = [
    { name: 'X', dir: new THREE.Vector3(1, 0, 0), hex: '#DC2626' },
    { name: 'Y', dir: new THREE.Vector3(0, 1, 0), hex: '#0F766E' },
    { name: 'Z', dir: new THREE.Vector3(0, 0, 1), hex: '#2563EB' },
  ];

  const upVec = new THREE.Vector3(0, 1, 0);
  const coneRadius = Math.max(maxDim * 0.014, 5.5);
  const coneHeight = coneRadius * 2.8;
  const shaftRadius = Math.max(maxDim * 0.0042, 1.8);

  for (const ax of axesMeta) {
    const isPrimary = ax.name === activeSliceAxis;
    const len = isPrimary ? axisReach * 1.06 : axisReach * 0.92;
    const col = new THREE.Color(ax.hex);

    // Full-span symmetric guide line
    const lineGeom = new THREE.BufferGeometry().setFromPoints([
      ax.dir.clone().multiplyScalar(-len * 0.78),
      ax.dir.clone().multiplyScalar(len),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: col,
      transparent: true,
      opacity: isPrimary ? 0.95 : 0.65,
    });
    gizmo.add(new THREE.Line(lineGeom, lineMat));

    // Solid shaft along positive direction for clear orientation cues
    const shaftLen = Math.max(10, len * 0.55);
    const r = isPrimary ? shaftRadius * 1.35 : shaftRadius;
    const shaftGeom = new THREE.CylinderGeometry(r, r, shaftLen, 10);
    const shaftMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: isPrimary ? 0.95 : 0.72,
    });
    const shaft = new THREE.Mesh(shaftGeom, shaftMat);
    shaft.quaternion.setFromUnitVectors(upVec, ax.dir);
    shaft.position.copy(ax.dir).multiplyScalar(len - shaftLen * 0.5 - coneHeight * 0.5);
    gizmo.add(shaft);

    // Arrowhead cone at positive tip
    const cr = isPrimary ? coneRadius * 1.25 : coneRadius;
    const ch = isPrimary ? coneHeight * 1.25 : coneHeight;
    const coneGeom = new THREE.ConeGeometry(cr, ch, 12);
    const coneMat = new THREE.MeshBasicMaterial({ color: col });
    const cone = new THREE.Mesh(coneGeom, coneMat);
    cone.quaternion.setFromUnitVectors(upVec, ax.dir);
    cone.position.copy(ax.dir).multiplyScalar(len);
    gizmo.add(cone);

    // Floating crisp X / Y / Z badge sprite
    const badge = createAxisBadgeSprite(ax.name, ax.hex, isPrimary, badgeSize);
    badge.position.copy(ax.dir).multiplyScalar(len + badgeSize * 0.9);
    gizmo.add(badge);
  }

  return gizmo;
}

export function Viewport3D({
  sourceGroup,
  packedMesh,
  previewPackedMesh,
  unrotatedPreviewMesh,
  targetSize,
  unrotatedSize,
  spinAxis = 'Y',
  axisRotationDeg = 0,
  pivotShift,
  slices,
  axis,
  sliceVector,
  showHeatmap = false,
  onExitHeatmap,
  materialPreset,
  selectedSliceId,
  onSelectSlice,
  viewMode,
  onViewModeChange,
  sliceGeometryMode,
  onSliceGeometryModeChange,
  explodedAmount,
  onExplodedChange,
  lang,
  activeModelId,
  modelSessionKey,
  framingSize,
  smoothLevel = 'off',
  uploadError,
  onRegisterCaptureFn,
}: Viewport3DProps) {
  const t = I18N[lang];
  const stationarySize = unrotatedSize ?? targetSize;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [showRef, setShowRef] = useState(false);
  const [showCutPlanes, setShowCutPlanes] = useState(true);
  const [showCutLabels, setShowCutLabels] = useState(true);
  const [colorSlicesMode, setColorSlicesMode] = useState(true);
  const [contextLost, setContextLost] = useState(false);

  // Use solid vertex-clustered preview mesh (ZERO confetti holes!) for WebGL slabs & heatmap
  const displayPackedMesh =
    previewPackedMesh && previewPackedMesh.triangleCount > 0 ? previewPackedMesh : packedMesh;

  // Memoize true 3D carved slab clipping (skip when viewing solid/wireframe/heatmap so Stage 1 prep & smoothing stay instant)
  const carvedSlabs = useMemo(() => {
    if (
      showHeatmap ||
      viewMode === 'solid' ||
      viewMode === 'wireframe' ||
      sliceGeometryMode !== '3d_relief' ||
      !displayPackedMesh ||
      displayPackedMesh.triangleCount === 0 ||
      slices.length === 0
    ) {
      return [];
    }
    return clipAllSlabsFromPackedMesh(displayPackedMesh, targetSize, axis, slices, {
      includeCaps: true,
    });
  }, [showHeatmap, viewMode, sliceGeometryMode, displayPackedMesh, targetSize, axis, slices]);

  // Refs for persistent Three.js objects so React updates never tear down the canvas
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const modelHolderRef = useRef<THREE.Group | null>(null);
  const sliceHolderRef = useRef<THREE.Group | null>(null);
  const cutPlaneHolderRef = useRef<THREE.Group | null>(null);
  const heatmapHolderRef = useRef<THREE.Group | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const sliceMeshesRef = useRef<Array<{ mesh: THREE.Object3D; sliceIndex: number; basePos: THREE.Vector3; sliceId: string }>>([]);
  const cutPlaneItemsRef = useRef<Array<{ group: THREE.Group; sliceIndex: number; basePos: THREE.Vector3 }>>([]);
  const explodedTargetRef = useRef(explodedAmount);
  const explodedCurrentRef = useRef(explodedAmount);
  const axisRef = useRef<SliceAxis>(axis);
  const onSelectSliceRef = useRef(onSelectSlice);
  const targetSizeRef = useRef(targetSize);
  const viewModeRef = useRef(viewMode);
  const lastFramedKeyRef = useRef<string>('');
  const lastFramedMaxDimRef = useRef<number>(0);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const contactDiscRef = useRef<THREE.Mesh | null>(null);

  explodedTargetRef.current = explodedAmount;
  axisRef.current = axis;
  onSelectSliceRef.current = onSelectSlice;
  targetSizeRef.current = targetSize;
  viewModeRef.current = viewMode;

  useEffect(() => {
    if (activeModelId !== 'ramadan_train') {
      setShowRef(false);
    }
  }, [activeModelId]);

  // Mount Three.js renderer & scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xedf0f3);
    scene.fog = new THREE.Fog(0xedf0f3, 4200, 9500);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(38, width / height, 10, 20000);
    camera.position.set(-1450, 1180, 1650);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Context loss safety
    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    // Procedural RoomEnvironment for crisp metallic brass/gold reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    // Balanced warm/cool 3-point lighting rig
    const hemi = new THREE.HemisphereLight(0xeef4fb, 0xc9c2b8, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff3de, 1.85);
    keyLight.position.set(-1200, 2000, 1400);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 200;
    keyLight.shadow.camera.far = 5200;
    keyLight.shadow.camera.left = -1200;
    keyLight.shadow.camera.right = 1200;
    keyLight.shadow.camera.top = 1200;
    keyLight.shadow.camera.bottom = -1200;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 2;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcde2f2, 0.72);
    rimLight.position.set(1300, 1100, -1400);
    scene.add(rimLight);

    // Studio floor & crisp architectural grid
    const floorGeom = new THREE.CircleGeometry(4200, 48);
    floorGeom.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xe6ebef,
      roughness: 0.94,
      metalness: 0.0,
    });
    const floor = new THREE.Mesh(floorGeom, floorMat);
    floor.position.y = -2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(3200, 32, 0xc4cdd6, 0xd9e0e7);
    grid.position.y = 0;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.75;
    scene.add(grid);
    gridRef.current = grid;

    // Soft contact shadow disc
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d');
    if (sctx) {
      const grad = sctx.createRadialGradient(64, 64, 10, 64, 64, 64);
      grad.addColorStop(0, 'rgba(20, 27, 36, 0.24)');
      grad.addColorStop(1, 'rgba(20, 27, 36, 0)');
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, 128, 128);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    shadowTex.colorSpace = THREE.SRGBColorSpace;
    const contactDisc = new THREE.Mesh(
      new THREE.CircleGeometry(900, 36).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    );
    contactDisc.position.y = 0.5;
    scene.add(contactDisc);
    contactDiscRef.current = contactDisc;

    // Groups for solid model, sliced slabs, cut planes & undercut heatmap
    const modelHolder = new THREE.Group();
    const sliceHolder = new THREE.Group();
    const cutPlaneHolder = new THREE.Group();
    const heatmapHolder = new THREE.Group();
    scene.add(modelHolder);
    scene.add(sliceHolder);
    scene.add(cutPlaneHolder);
    scene.add(heatmapHolder);
    modelHolderRef.current = modelHolder;
    sliceHolderRef.current = sliceHolder;
    cutPlaneHolderRef.current = cutPlaneHolder;
    heatmapHolderRef.current = heatmapHolder;

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 260;
    controls.maxDistance = 5500;
    controls.target.set(0, 420, 0);
    controls.update();
    controlsRef.current = controls;

    // Coalesced on-demand renderer with software-WebGL pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const applyExplode = (amount: number) => {
      const items = sliceMeshesRef.current;
      const cutItems = cutPlaneItemsRef.current;
      const count = items.length;
      const cutCount = cutItems.length;
      const maxCount = Math.max(count, cutCount);
      if (maxCount <= 1) return;
      const ax = axisRef.current;
      const ts = targetSizeRef.current;
      const vm = viewModeRef.current;
      const span = ax === 'X' ? ts.x : ax === 'Y' ? ts.y : ts.z;
      const maxGap = Math.min(55, Math.max(18, (span * 1.15) / maxCount));
      const gap = amount * maxGap; // adaptive mm separation per layer
      const midIdx = (maxCount - 1) * 0.5;

      for (let i = 0; i < count; i++) {
        const it = items[i];
        const delta = (it.sliceIndex - midIdx) * gap;
        it.mesh.position.copy(it.basePos);
        if (ax === 'Y') it.mesh.position.y += Math.max(0, it.sliceIndex * gap);
        else if (ax === 'X') it.mesh.position.x += delta;
        else it.mesh.position.z += delta;
      }

      const explodePlanes = vm === 'sliced' || vm === 'hybrid';
      for (let i = 0; i < cutCount; i++) {
        const ci = cutItems[i];
        ci.group.position.copy(ci.basePos);
        if (explodePlanes) {
          const delta = (ci.sliceIndex - midIdx) * gap;
          if (ax === 'Y') ci.group.position.y += Math.max(0, ci.sliceIndex * gap);
          else if (ax === 'X') ci.group.position.x += delta;
          else ci.group.position.z += delta;
        }
      }
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const diff = Math.abs(explodedCurrentRef.current - explodedTargetRef.current);
        if (diff > 0.002) {
          explodedCurrentRef.current = isSoftwareGl
            ? explodedTargetRef.current
            : THREE.MathUtils.damp(explodedCurrentRef.current, explodedTargetRef.current, 10, 0.016);
          applyExplode(explodedCurrentRef.current);
          if (Math.abs(explodedCurrentRef.current - explodedTargetRef.current) > 0.002) {
            renderDirty = true;
          }
        }
        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    // Click raycasting on slice slabs
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      if (viewModeRef.current === 'solid') return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const targets = sliceMeshesRef.current.map((s) => s.mesh);
      const hits = raycaster.intersectObjects(targets, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj) {
          if (obj.userData?.sliceId) {
            onSelectSliceRef.current(obj.userData.sliceId as string);
            return;
          }
          obj = obj.parent;
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver so container width changes always fit cleanly
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 100);
        const h = Math.max(entry.contentRect.height, 100);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    ro.observe(container);

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      disposeObject3D(modelHolder);
      disposeObject3D(sliceHolder);
      disposeObject3D(cutPlaneHolder);
      disposeObject3D(heatmapHolder);
      shadowTex.dispose();
      floorGeom.dispose();
      floorMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Register synchronous WebGL snapshot function for A4 Exploded-View PDF export
  useEffect(() => {
    if (!onRegisterCaptureFn) return;
    const captureFn = (): string | null => {
      const renderer = rendererRef.current;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      if (!renderer || !scene || !camera) return null;
      try {
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    };
    onRegisterCaptureFn(captureFn);
    return () => onRegisterCaptureFn(null);
  }, [onRegisterCaptureFn]);

  // Live Red 3D Undercut Heatmap overlay when toggled
  useEffect(() => {
    const holder = heatmapHolderRef.current;
    if (!holder) return;
    while (holder.children.length > 0) {
      const ch = holder.children[0];
      disposeObject3D(ch);
      holder.remove(ch);
    }
    const heatSourceMesh =
      unrotatedPreviewMesh && unrotatedPreviewMesh.triangleCount > 0
        ? unrotatedPreviewMesh
        : displayPackedMesh;
    if (!showHeatmap || !heatSourceMesh || heatSourceMesh.triangleCount === 0) {
      holder.visible = false;
      requestRenderRef.current?.();
      return;
    }

    // Use solid vertex-clustered stationary mesh for crisp continuous heatmap
    const heatMeshSrc =
      heatSourceMesh.triangleCount > 120_000
        ? simplifyPackedMesh(heatSourceMesh, 110_000)
        : heatSourceMesh;

    const normDeg = normalizeRotationDeg(axisRotationDeg);
    const totalPlan = slices.reduce((sum, s) => sum + s.thickness, 0) || 1;
    const axisSpan = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    const fitRatio = axisSpan / totalPlan;
    const flippedBands = slices
      .filter((s) => s.flippedOnMachine)
      .map((s) => ({ start: s.offsetStart * fitRatio, end: s.offsetEnd * fitRatio }));

    const baseToolDir: Vec3 =
      axis === 'X' ? { x: 1, y: 0, z: 0 } : axis === 'Z' ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 };
    const toolDir = rotateDirectionAroundAxis(baseToolDir, spinAxis, normDeg);
    const mask = computeTriangleUndercutMask(
      heatMeshSrc,
      toolDir,
      normDeg < 1e-4
        ? {
            axis,
            targetSize: stationarySize,
            flippedBands,
          }
        : undefined
    );
    const n = heatMeshSrc.triangleCount;
    const pos = heatMeshSrc.positions;
    const b = heatMeshSrc.bounds;
    const sx = b.size.x > 1e-6 ? stationarySize.x / b.size.x : 1;
    const sy = b.size.y > 1e-6 ? stationarySize.y / b.size.y : 1;
    const sz = b.size.z > 1e-6 ? stationarySize.z / b.size.z : 1;

    const verts = new Float32Array(n * 9);
    const colors = new Float32Array(n * 9);
    let wIdx = 0;

    const safeColor = new THREE.Color('#0E5E54');
    const warnColor = new THREE.Color('#EA580C');
    const badColor = new THREE.Color('#DC2626');
    const tmpColor = new THREE.Color();

    for (let t = 0; t < n; t++) {
      const sev = mask[t];
      const o = t * 9;
      // Deep slate-teal = reachable 3-axis, Orange -> Vivid Crimson Red = undercut overhang
      if (sev > 0.05) {
        tmpColor.copy(warnColor).lerp(badColor, Math.min(1, sev * 1.15));
      } else {
        tmpColor.copy(safeColor);
      }

      for (let v = 0; v < 3; v++) {
        const vo = o + v * 3;
        verts[wIdx] = (pos[vo] - b.center.x) * sx;
        verts[wIdx + 1] = (pos[vo + 1] - b.min.y) * sy;
        verts[wIdx + 2] = (pos[vo + 2] - b.center.z) * sz;
        colors[wIdx] = tmpColor.r;
        colors[wIdx + 1] = tmpColor.g;
        colors[wIdx + 2] = tmpColor.b;
        wIdx += 3;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (smoothLevel !== 'off') {
      const smoothNormals = computeSmoothVertexNormals(verts, getCreaseAngleForSmoothing(smoothLevel));
      geom.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
    } else {
      geom.computeVertexNormals();
    }

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.35,
      side: THREE.DoubleSide,
    });
    const heatMesh = new THREE.Mesh(geom, mat);
    holder.add(heatMesh);
    holder.visible = true;
    if (modelHolderRef.current) modelHolderRef.current.visible = false;
    if (sliceHolderRef.current) sliceHolderRef.current.visible = false;
    requestRenderRef.current?.();
  }, [showHeatmap, unrotatedPreviewMesh, displayPackedMesh, stationarySize, targetSize, axis, spinAxis, axisRotationDeg, slices, smoothLevel]);

  // Update source solid model when model or target size changes
  useEffect(() => {
    const holder = modelHolderRef.current;
    if (!holder || !sourceGroup) return;
    while (holder.children.length > 0) {
      const child = holder.children[0];
      holder.remove(child);
    }

    const clone = sourceGroup.clone(true);
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxRaw = Math.max(size.x, size.y, size.z);
    if (maxRaw > 1e-5) {
      clone.position.set(-center.x, -box.min.y, -center.z);
      const scaleWrap = new THREE.Group();
      scaleWrap.add(clone);
      const sx = size.x > 0.001 ? stationarySize.x / size.x : 1;
      const sy = size.y > 0.001 ? stationarySize.y / size.y : 1;
      const sz = size.z > 0.001 ? stationarySize.z / size.z : 1;
      scaleWrap.scale.set(sx, sy, sz);
      scaleWrap.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.castShadow = !isSoftwareGl;
          c.receiveShadow = true;
          if (c.material && viewMode === 'wireframe') {
            const m = Array.isArray(c.material) ? c.material : [c.material];
            m.forEach((mat) => {
              if ('wireframe' in mat) (mat as THREE.MeshStandardMaterial).wireframe = true;
            });
          } else if (c.material && viewMode === 'hybrid') {
            const clonedMat = (c.material as THREE.MeshStandardMaterial).clone();
            clonedMat.transparent = true;
            clonedMat.opacity = 0.28;
            clonedMat.depthWrite = false;
            c.material = clonedMat;
          }
        }
      });
      holder.add(scaleWrap);
    }

    // Auto-frame camera, clipping planes, and studio floor grid when a new model loads or unrotated dimensions change substantially
    const refFrameSize = framingSize ?? stationarySize;
    const frameKey = modelSessionKey ?? activeModelId;
    const frameMaxDim = Math.max(refFrameSize.x, refFrameSize.y, refFrameSize.z, 40);
    const maxDim = Math.max(stationarySize.x, stationarySize.y, stationarySize.z, 40);
    const scaleDelta =
      lastFramedMaxDimRef.current > 0
        ? Math.abs(frameMaxDim - lastFramedMaxDimRef.current) / lastFramedMaxDimRef.current
        : 1;
    if (lastFramedKeyRef.current !== frameKey || scaleDelta > 0.15) {
      lastFramedKeyRef.current = frameKey;
      lastFramedMaxDimRef.current = frameMaxDim;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (camera && controls) {
        camera.near = Math.max(0.5, maxDim / 500);
        camera.far = Math.max(20000, maxDim * 25);
        camera.updateProjectionMatrix();
        controls.minDistance = Math.max(20, maxDim * 0.25);
        controls.maxDistance = Math.max(5500, maxDim * 8);
        const cy = Math.max(1, stationarySize.y * 0.48);
        camera.position.set(-maxDim * 1.55, cy + maxDim * 0.85, maxDim * 1.72);
        controls.target.set(0, cy, 0);
        controls.update();
      }
      if (gridRef.current) {
        const gs = Math.max(0.25, Math.min(3, maxDim / 1200));
        gridRef.current.scale.set(gs, 1, gs);
      }
      if (contactDiscRef.current) {
        const cs = Math.max(0.15, Math.min(3, maxDim / 1100));
        contactDiscRef.current.scale.set(cs, 1, cs);
      }
    }

    const noSlicesFallback = viewMode === 'sliced' && sliceMeshesRef.current.length === 0;
    holder.visible =
      !showHeatmap &&
      (viewMode === 'solid' || viewMode === 'hybrid' || viewMode === 'wireframe' || noSlicesFallback);
    requestRenderRef.current?.();
  }, [sourceGroup, stationarySize, viewMode, showHeatmap, modelSessionKey, activeModelId, framingSize]);

  // Rebuild 3D carved CNC slabs OR flat 2D extruded laser slabs rotated via inverse pivot so model footprint stays stationary
  useEffect(() => {
    const holder = sliceHolderRef.current;
    if (!holder) return;
    while (holder.children.length > 0) {
      const ch = holder.children[0];
      disposeObject3D(ch);
      holder.remove(ch);
    }
    sliceMeshesRef.current = [];

    const slicePivot = createPivotGroupPair(
      stationarySize,
      targetSize,
      spinAxis,
      axisRotationDeg,
      pivotShift
    );
    holder.add(slicePivot.outer);
    const slabContainer = slicePivot.inner;

    const totalPlan = slices.reduce((sum, s) => sum + s.thickness, 0);
    const axisSpan = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    const minCoord = axis === 'Y' ? 0 : -axisSpan * 0.5;
    const fitRatio = totalPlan > 0.1 ? axisSpan / totalPlan : 1;

    const baseColor = new THREE.Color(materialPreset.colorHex);
    const edgeColor = new THREE.Color(materialPreset.edgeColorHex);
    const selectedColor = new THREE.Color(0xe0a024);
    const oversizeColor = new THREE.Color(0xdc2626);

    const activeCount = Math.max(1, slices.length);
    const maxGap = Math.min(55, Math.max(18, (axisSpan * 1.15) / activeCount));
    const gap = explodedCurrentRef.current * maxGap;
    const midIdx = (activeCount - 1) * 0.5;

    if (sliceGeometryMode === '3d_relief' && carvedSlabs.length > 0) {
      const isLightMat = materialPreset.category === 'foam';
      carvedSlabs.forEach((slab) => {
        if (slab.triangleCount === 0) return;
        const slice = slices[slab.sliceIndex];
        if (!slice || !slice.enabled) return;

        const isSelected = slab.sliceId === selectedSliceId;
        const isOversized = !slice.fitsSheet && !slice.fitsSheetRotated;
        const shade = slab.sliceIndex % 2 === 0 ? (isLightMat ? 0.93 : 1.0) : (isLightMat ? 0.78 : 0.85);
        const paletteColor = new THREE.Color(getSliceColorHex(slab.sliceIndex));
        const paletteEdge = new THREE.Color(getSliceEdgeHex(slab.sliceIndex));

        const slabColor = isSelected
          ? selectedColor
          : isOversized
            ? oversizeColor
            : colorSlicesMode
              ? paletteColor
              : baseColor.clone().multiplyScalar(shade);

        const mat = new THREE.MeshStandardMaterial({
          color: slabColor,
          roughness: colorSlicesMode
            ? 0.72
            : materialPreset.category === 'acrylic'
              ? 0.25
              : materialPreset.category === 'foam'
                ? 0.78
                : 0.62,
          metalness: colorSlicesMode ? 0.04 : 0.05,
          envMapIntensity: colorSlicesMode ? 0.45 : isLightMat ? 0.55 : 0.85,
          transparent: !colorSlicesMode && materialPreset.category === 'acrylic',
          opacity: !colorSlicesMode && materialPreset.category === 'acrylic' ? 0.84 : 1.0,
          side: THREE.DoubleSide,
        });

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(slab.positions, 3));
        if (smoothLevel !== 'off') {
          const smoothNormals = computeSmoothVertexNormals(
            slab.positions,
            getCreaseAngleForSmoothing(smoothLevel)
          );
          geom.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
        } else {
          geom.computeVertexNormals();
        }

        const mesh = new THREE.Mesh(geom, mat);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = true;
        mesh.userData = { sliceId: slab.sliceId };

        const group = new THREE.Group();
        group.userData = { sliceId: slab.sliceId };
        group.add(mesh);

        // Crisp seam outline on moderate-density slabs; exact contour cut lines cover ultra-dense meshes too
        if (slab.triangleCount <= 6000) {
          const edges = new THREE.EdgesGeometry(geom, 36);
          const lineMat = new THREE.LineBasicMaterial({
            color: isSelected
              ? 0x4a2e00
              : colorSlicesMode
                ? paletteEdge
                : 0x1d2d3a,
            transparent: true,
            opacity: isSelected ? 0.92 : colorSlicesMode ? 0.42 : isLightMat ? 0.36 : 0.26,
          });
          mesh.add(new THREE.LineSegments(edges, lineMat));
        }

        const basePos = new THREE.Vector3(0, 0, 0);
        group.position.copy(basePos);
        if (axis === 'Y') group.position.y += Math.max(0, slab.sliceIndex * gap);
        else if (axis === 'X') group.position.x += (slab.sliceIndex - midIdx) * gap;
        else group.position.z += (slab.sliceIndex - midIdx) * gap;

        slabContainer.add(group);
        sliceMeshesRef.current.push({
          mesh: group,
          sliceIndex: slab.sliceIndex,
          basePos,
          sliceId: slab.sliceId,
        });
      });
    } else {
      slices.forEach((slice, idx) => {
        if (!slice.enabled || slice.contours.length === 0) return;

        const outers = slice.contours.filter((c) => !c.isHole);
        const holes = slice.contours.filter((c) => c.isHole);
        if (outers.length === 0) return;

        const isSelected = slice.id === selectedSliceId;
        const isOversized = !slice.fitsSheet && !slice.fitsSheetRotated;
        const slabThickness = Math.max(1.5, slice.thickness * fitRatio - 0.8);

        // Distinct color-coded slabs (or subtle alternating shade in realistic material mode)
        const shade = idx % 2 === 0 ? 1.0 : 0.86;
        const paletteColor = new THREE.Color(getSliceColorHex(idx));
        const paletteEdge = new THREE.Color(getSliceEdgeHex(idx));
        const faceMat = new THREE.MeshStandardMaterial({
          color: isSelected
            ? selectedColor
            : isOversized
              ? oversizeColor
              : colorSlicesMode
                ? paletteColor
                : baseColor.clone().multiplyScalar(shade),
          roughness: colorSlicesMode
            ? 0.72
            : materialPreset.category === 'acrylic'
              ? 0.25
              : materialPreset.category === 'foam'
                ? 0.84
                : 0.68,
          metalness: 0.03,
          transparent: !colorSlicesMode && materialPreset.category === 'acrylic',
          opacity: !colorSlicesMode && materialPreset.category === 'acrylic' ? 0.82 : 1.0,
        });

        const sideMat = new THREE.MeshStandardMaterial({
          color: isSelected
            ? 0xa67016
            : isOversized
              ? 0x991b1b
              : colorSlicesMode
                ? paletteEdge
                : edgeColor.clone().multiplyScalar(shade),
          roughness: 0.8,
          metalness: 0.02,
        });

        const group = new THREE.Group();
        group.userData = { sliceId: slice.id };

        for (const outer of outers) {
          if (outer.points.length < 3) continue;
          const shape = new THREE.Shape();
          shape.moveTo(outer.points[0].x, outer.points[0].y);
          for (let p = 1; p < outer.points.length; p++) {
            shape.lineTo(outer.points[p].x, outer.points[p].y);
          }
          shape.closePath();

          // Assign existing holes + Smart Hollowing internal cavities inside outer's bbox
          const allHoles = [...holes, ...(slice.cavityContours ?? [])];
          for (const h of allHoles) {
            if (h.points.length < 3) continue;
            const hp = h.points[0];
            if (
              hp.x >= outer.bbox.minX &&
              hp.x <= outer.bbox.maxX &&
              hp.y >= outer.bbox.minY &&
              hp.y <= outer.bbox.maxY
            ) {
              const path = new THREE.Path();
              path.moveTo(h.points[0].x, h.points[0].y);
              for (let p = 1; p < h.points.length; p++) {
                path.lineTo(h.points[p].x, h.points[p].y);
              }
              path.closePath();
              shape.holes.push(path);
            }
          }

          try {
            const geom = new THREE.ExtrudeGeometry(shape, {
              depth: slabThickness,
              bevelEnabled: false,
              curveSegments: 1,
            });

            const mesh = new THREE.Mesh(geom, [faceMat, sideMat]);
            mesh.castShadow = !isSoftwareGl;
            mesh.receiveShadow = true;
            mesh.userData = { sliceId: slice.id };

            const edges = new THREE.EdgesGeometry(geom, 35);
            const lineMat = new THREE.LineBasicMaterial({
              color: isSelected ? 0x5f3d06 : 0x26323e,
              transparent: true,
              opacity: isSelected ? 0.85 : 0.22,
            });
            const wire = new THREE.LineSegments(edges, lineMat);
            mesh.add(wire);
            group.add(mesh);
          } catch {
            // Skip rare degenerate self-intersecting polygons safely
          }
        }

        const startPos = minCoord + slice.offsetStart * fitRatio;
        const basePos = new THREE.Vector3();

        if (axis === 'Y') {
          group.rotation.x = Math.PI / 2;
          basePos.set(0, startPos + slabThickness, 0);
        } else if (axis === 'X') {
          group.rotation.y = -Math.PI / 2;
          basePos.set(startPos + slabThickness, 0, 0);
        } else {
          basePos.set(0, 0, startPos);
        }

        group.position.copy(basePos);
        if (axis === 'Y') group.position.y += Math.max(0, idx * gap);
        else if (axis === 'X') group.position.x += (idx - midIdx) * gap;
        else group.position.z += (idx - midIdx) * gap;

        slabContainer.add(group);
        sliceMeshesRef.current.push({ mesh: group, sliceIndex: idx, basePos, sliceId: slice.id });
      });
    }

    const hasSlabs = sliceMeshesRef.current.length > 0;
    holder.visible = !showHeatmap && (viewMode === 'sliced' || viewMode === 'hybrid');
    if (modelHolderRef.current && !showHeatmap) {
      modelHolderRef.current.visible =
        viewMode === 'solid' ||
        viewMode === 'hybrid' ||
        viewMode === 'wireframe' ||
        (viewMode === 'sliced' && !hasSlabs);
    }
    requestRenderRef.current?.();
  }, [slices, carvedSlabs, sliceGeometryMode, axis, stationarySize, targetSize, spinAxis, axisRotationDeg, pivotShift, materialPreset, selectedSliceId, viewMode, showHeatmap, colorSlicesMode, smoothLevel]);

  // Rebuild crisp 3D contour cut lines, bounding cut-plane frames, and optional slice labels
  // across ALL models (procedural & huge STLs) and ALL view modes (solid, hybrid, sliced, wireframe)
  useEffect(() => {
    const holder = cutPlaneHolderRef.current;
    if (!holder) return;
    while (holder.children.length > 0) {
      const ch = holder.children[0];
      disposeObject3D(ch);
      holder.remove(ch);
    }
    cutPlaneItemsRef.current = [];

    if ((!showCutPlanes && !showCutLabels) || slices.length === 0) {
      holder.visible = false;
      requestRenderRef.current?.();
      return;
    }

    const cutPivot = createPivotGroupPair(
      stationarySize,
      targetSize,
      spinAxis,
      axisRotationDeg,
      pivotShift
    );
    holder.add(cutPivot.outer);
    const cutContainer = cutPivot.inner;

    if (showCutPlanes) {
      cutContainer.add(
        createSlicingAxisGizmo(
          stationarySize,
          axis,
          spinAxis,
          axisRotationDeg,
          cutPivot.resolvedShift
        )
      );
    }

    const totalPlan = slices.reduce((sum, s) => sum + s.thickness, 0) || 1;
    const axisSpan = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    const maxDim = Math.max(targetSize.x, targetSize.y, targetSize.z, 60);
    const minCoord = axis === 'Y' ? 0 : -axisSpan * 0.5;
    const fitRatio = axisSpan / totalPlan;

    const isDense = slices.length > 24;
    const explodePlanes = viewMode === 'sliced' || viewMode === 'hybrid';
    const activeCount = Math.max(1, slices.length);
    const maxGap = Math.min(55, Math.max(18, (axisSpan * 1.15) / activeCount));
    const gap = explodePlanes ? explodedCurrentRef.current * maxGap : 0;
    const midIdx = (activeCount - 1) * 0.5;

    const selectedIdx = selectedSliceId
      ? slices.findIndex((s) => s.id === selectedSliceId)
      : -1;
    const visibleLabelIndices = getVisibleCutLabelIndices(
      slices.length,
      selectedIdx >= 0 ? selectedIdx : null,
      slices.length <= 14 ? slices.length : 12
    );
    const labelWorldHeight = Math.max(maxDim * 0.032, 12);
    const baseTickLength = Math.max(maxDim * 0.068, 20);
    const avgSliceStep = axisSpan / Math.max(1, visibleLabelIndices.size);
    const needsStagger = avgSliceStep < labelWorldHeight * 1.9;
    const compactLabels = slices.length > 10;
    let visibleLabelOrdinal = 0;

    const frameW = axis === 'X' ? targetSize.z * 1.08 : targetSize.x * 1.08;
    const frameH = axis === 'Y' ? targetSize.z * 1.08 : targetSize.y * 1.08;
    const halfW = frameW * 0.5;
    const halfH = frameH * 0.5;
    const basePlaneGeom = new THREE.PlaneGeometry(frameW, frameH);
    const baseEdgeGeom = new THREE.EdgesGeometry(basePlaneGeom);

    slices.forEach((s, idx) => {
      if (!s.enabled) return;
      const isSelected = s.id === selectedSliceId;
      const accentHex = isSelected ? '#B45309' : colorSlicesMode ? getSliceEdgeHex(idx) : '#C26B0E';
      const swatchHex = isSelected ? '#D97706' : colorSlicesMode ? getSliceColorHex(idx) : '#D97706';

      const sliceGroup = new THREE.Group();
      const basePos = new THREE.Vector3(0, 0, 0);
      const posEnd = minCoord + s.offsetEnd * fitRatio;
      const posMid = minCoord + s.offsetCenter * fitRatio;

      if (showCutPlanes) {
        // 1. Exact 2D contour cut line wrapped directly on the mesh / carved slab profile
        if (s.contours.length > 0) {
          const segPositions: number[] = [];
          const bump = 1.005; // tiny outward scale to prevent z-fighting on solid/carved shells
          for (const c of s.contours) {
            const pts = c.points;
            if (pts.length < 2) continue;
            // Compute contour center for subtle outward push so lines sit crisply above geometry
            const cx = (c.bbox.minX + c.bbox.maxX) * 0.5;
            const cy = (c.bbox.minY + c.bbox.maxY) * 0.5;
            for (let p = 0; p < pts.length; p++) {
              const a = pts[p];
              const b = pts[(p + 1) % pts.length];
              const wa = contourPointToWorld3D(
                cx + (a.x - cx) * bump,
                cy + (a.y - cy) * bump,
                posMid,
                axis
              );
              const wb = contourPointToWorld3D(
                cx + (b.x - cx) * bump,
                cy + (b.y - cy) * bump,
                posMid,
                axis
              );
              segPositions.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);
            }
          }
          if (segPositions.length > 0) {
            const contourGeom = new THREE.BufferGeometry();
            contourGeom.setAttribute('position', new THREE.Float32BufferAttribute(segPositions, 3));
            const contourMat = new THREE.LineBasicMaterial({
              color: new THREE.Color(isSelected ? '#B45309' : viewMode === 'solid' || !colorSlicesMode ? '#B45309' : accentHex),
              transparent: true,
              opacity: isSelected ? 1.0 : viewMode === 'solid' ? 0.92 : isDense ? 0.58 : 0.85,
              depthTest: true,
            });
            const contourLines = new THREE.LineSegments(contourGeom, contourMat);
            contourLines.renderOrder = 20;
            sliceGroup.add(contourLines);
          }
        }

        // 2. Architectural outer cut-plane frame aligned with the slice parting boundary
        const frameMat = new THREE.LineBasicMaterial({
          color: new THREE.Color(isSelected ? '#B45309' : colorSlicesMode ? accentHex : '#D97706'),
          transparent: true,
          opacity: isSelected ? 0.95 : isDense ? 0.22 : 0.36,
        });
        const frame = new THREE.LineSegments(baseEdgeGeom.clone(), frameMat);
        if (axis === 'Y') {
          frame.rotation.x = Math.PI / 2;
          frame.position.set(0, posEnd, 0);
        } else if (axis === 'X') {
          frame.rotation.y = Math.PI / 2;
          frame.position.set(posEnd, targetSize.y * 0.5, 0);
        } else {
          frame.position.set(0, targetSize.y * 0.5, posEnd);
        }
        if (sliceVector?.mode === 'custom') {
          frame.rotation.x += (sliceVector.tiltADeg * Math.PI) / 180;
          frame.rotation.z += (sliceVector.tiltBDeg * Math.PI) / 180;
        }
        sliceGroup.add(frame);

        // Subtle tinted plane fill ONLY for the selected slice so it pops unmistakably
        if (isSelected) {
          const fillMat = new THREE.MeshBasicMaterial({
            color: 0xd97706,
            transparent: true,
            opacity: 0.08,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const fillMesh = new THREE.Mesh(basePlaneGeom.clone(), fillMat);
          fillMesh.rotation.copy(frame.rotation);
          fillMesh.position.copy(frame.position);
          sliceGroup.add(fillMesh);
        }
      }

      // 3. Toggleable floating ruler labels along one clean outer edge (staggered when dense)
      if (showCutLabels && visibleLabelIndices.has(idx)) {
        const staggerTier = needsStagger ? visibleLabelOrdinal % 2 : 0;
        visibleLabelOrdinal++;
        const tickLength = baseTickLength + staggerTier * (labelWorldHeight * (compactLabels ? 2.4 : 4.2));
        let startPt: THREE.Vector3;
        let endPt: THREE.Vector3;
        if (axis === 'Y') {
          startPt = new THREE.Vector3(halfW, posMid, 0);
          endPt = new THREE.Vector3(halfW + tickLength, posMid, 0);
        } else if (axis === 'X') {
          startPt = new THREE.Vector3(posMid, targetSize.y * 0.5, halfW);
          endPt = new THREE.Vector3(posMid, targetSize.y * 0.5, halfW + tickLength);
        } else {
          startPt = new THREE.Vector3(halfW, targetSize.y * 0.5, posMid);
          endPt = new THREE.Vector3(halfW + tickLength, targetSize.y * 0.5, posMid);
        }

        const tickGeom = new THREE.BufferGeometry().setFromPoints([startPt, endPt]);
        const tickMat = new THREE.LineBasicMaterial({
          color: new THREE.Color(isSelected ? '#B45309' : accentHex),
          transparent: true,
          opacity: isSelected ? 0.98 : 0.65,
        });
        sliceGroup.add(new THREE.Line(tickGeom, tickMat));

        const useCompact = compactLabels && !isSelected;
        const baseLabelText = formatCutLineLabel(s.index + 1, s.thickness, lang, useCompact);
        const labelText = s.flippedOnMachine ? `${baseLabelText} ↻` : baseLabelText;
        const sprite = createCutLabelSprite(labelText, swatchHex, isSelected || Boolean(s.flippedOnMachine), labelWorldHeight);
        // Position sprite slightly past the tick end
        const labelOffset = labelWorldHeight * (useCompact ? 1.15 : 1.9);
        sprite.position.copy(endPt);
        if (axis === 'X') sprite.position.z += labelOffset;
        else sprite.position.x += labelOffset;
        sliceGroup.add(sprite);
      }

      sliceGroup.position.copy(basePos);
      if (explodePlanes) {
        if (axis === 'Y') sliceGroup.position.y += Math.max(0, idx * gap);
        else if (axis === 'X') sliceGroup.position.x += (idx - midIdx) * gap;
        else sliceGroup.position.z += (idx - midIdx) * gap;
      }

      cutContainer.add(sliceGroup);
      cutPlaneItemsRef.current.push({ group: sliceGroup, sliceIndex: idx, basePos });
    });

    basePlaneGeom.dispose();
    baseEdgeGeom.dispose();

    holder.visible = true;
    requestRenderRef.current?.();
  }, [
    showCutPlanes,
    showCutLabels,
    colorSlicesMode,
    slices,
    axis,
    stationarySize,
    targetSize,
    spinAxis,
    axisRotationDeg,
    pivotShift,
    sliceVector,
    selectedSliceId,
    viewMode,
    lang,
  ]);

  // Trigger damped explode transition
  useEffect(() => {
    requestRenderRef.current?.();
  }, [explodedAmount]);

  const handleResetView = () => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const maxDim = Math.max(stationarySize.x, stationarySize.y, stationarySize.z, 40);
    const cy = Math.max(1, stationarySize.y * 0.48);
    camera.near = Math.max(0.5, maxDim / 500);
    camera.far = Math.max(20000, maxDim * 25);
    camera.updateProjectionMatrix();
    camera.position.set(-maxDim * 1.55, cy + maxDim * 0.85, maxDim * 1.72);
    controls.target.set(0, cy, 0);
    controls.update();
    requestRenderRef.current?.();
  };

  const viewPreset = (preset: 'iso' | 'front' | 'top' | 'side') => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const d = Math.max(stationarySize.x, stationarySize.y, stationarySize.z, 40) * 1.8;
    const cy = Math.max(1, stationarySize.y * 0.45);
    if (preset === 'front') camera.position.set(0, cy, d);
    else if (preset === 'top') camera.position.set(0, d * 1.25, Math.max(1, d * 0.02));
    else if (preset === 'side') camera.position.set(-d, cy, 0);
    else camera.position.set(-d * 0.65, cy + d * 0.48, d * 0.72);
    controls.target.set(0, cy, 0);
    controls.update();
    requestRenderRef.current?.();
  };

  const flippedCount = slices.filter((s) => s.flippedOnMachine).length;

  return (
    <div
      className="relative flex-1 h-full min-h-[420px] bg-[#EDF0F3] overflow-hidden select-none"
      data-cut-lines={showCutPlanes ? 'on' : 'off'}
      data-cut-labels={showCutLabels ? 'on' : 'off'}
      data-color-mode={colorSlicesMode ? 'multicolor' : 'material'}
      data-flipped-count={flippedCount}
      data-smooth-level={smoothLevel}
      data-spin-axis={spinAxis}
      data-spin-deg={Math.round(normalizeRotationDeg(axisRotationDeg))}
    >
      {/* Dedicated empty mount div for Three.js WebGL canvas */}
      <div
        ref={mountRef}
        data-testid="viewport-3d-canvas"
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#EDF0F3] text-[#141B24] p-6 text-center">
          <p className="text-sm font-medium">WebGL context interrupted. Restoring viewport...</p>
        </div>
      )}

      {uploadError && (
        <div
          role="alert"
          className="absolute top-14 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-20 px-4 py-2 rounded-lg bg-[#FCEAEA] border border-[#F3BABA] text-[#991B1B] text-xs font-semibold shadow-sm max-w-[90%]"
        >
          {uploadError}
        </div>
      )}

      {/* Top toolbar + camera presets unified in one flex row so controls never overlap */}
      <div className="absolute top-3 inset-x-3 z-10 flex items-start justify-between gap-2 pointer-events-none">
      <div className="flex flex-nowrap overflow-x-auto no-scrollbar sm:overflow-visible sm:flex-wrap items-center gap-1.5 pointer-events-auto min-w-0 max-w-full">
        <div className="flex items-center gap-0.5 p-1 bg-white border border-[#D9E0E7] rounded-lg shadow-xs">
          {(['sliced', 'hybrid', 'solid', 'wireframe'] as ViewMode3D[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                onExitHeatmap?.();
                onViewModeChange(mode);
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === mode
                  ? 'bg-[#136355] text-white'
                  : 'text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7]'
              }`}
            >
              {t.viewModes[mode]}
            </button>
          ))}
        </div>

        {/* Live 3D Carved (CNC Router) vs 2D Flat (Laser) slice mode toggle */}
        <div
          className="flex items-center gap-0.5 p-1 bg-white border border-[#D9E0E7] rounded-lg shadow-xs"
          role="group"
          aria-label={t.sliceModeLabel}
        >
          <button
            type="button"
            onClick={() => {
              onExitHeatmap?.();
              onSliceGeometryModeChange('3d_relief');
            }}
            title={t.sliceModeHint3D}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sliceGeometryMode === '3d_relief'
                ? 'bg-[#136355] text-white'
                : 'text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7]'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>{t.sliceMode3D}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onExitHeatmap?.();
              onSliceGeometryModeChange('2d_profile');
            }}
            title={t.sliceModeHint2D}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sliceGeometryMode === '2d_profile'
                ? 'bg-[#A67016] text-white'
                : 'text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7]'
            }`}
          >
            <Square className="w-3 h-3" />
            <span>{t.sliceMode2D}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleResetView}
          aria-label={t.resetView}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-[#D9E0E7] rounded-lg text-xs font-semibold text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7] shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t.resetView}</span>
        </button>

        {/* Paired Cut Lines + Toggleable Line Labels controls */}
        <div className="flex items-center gap-0.5 p-1 bg-white border border-[#D9E0E7] rounded-lg shadow-xs">
          <button
            type="button"
            aria-pressed={showCutPlanes}
            onClick={() => setShowCutPlanes((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showCutPlanes
                ? 'bg-[#FAF1DF] text-[#8B5A0E]'
                : 'text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{t.showCutPlanes}</span>
          </button>
          <button
            type="button"
            aria-pressed={showCutLabels}
            title={t.cutLabelsHint}
            onClick={() => {
              setShowCutLabels((prev) => {
                const next = !prev;
                if (next && !showCutPlanes) setShowCutPlanes(true);
                return next;
              });
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showCutLabels
                ? 'bg-[#136355] text-white'
                : 'text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7]'
            }`}
          >
            <Tag className="w-3 h-3" />
            <span>{t.showCutLabels}</span>
          </button>
        </div>

        {/* Distinct Multicolor Slice Separation toggle */}
        <button
          type="button"
          aria-pressed={colorSlicesMode}
          title={t.colorModeHint}
          onClick={() => setColorSlicesMode((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 border rounded-lg text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            colorSlicesMode
              ? 'bg-[#E6F4F1] border-[#9AD2C7] text-[#0E4D42]'
              : 'bg-white border-[#D9E0E7] text-[#4B5868] hover:text-[#141B24]'
          }`}
        >
          <Palette className="w-3.5 h-3.5" />
          <span>{colorSlicesMode ? t.colorModeSlices : t.colorModeMaterial}</span>
        </button>

        {activeModelId === 'ramadan_train' && (
          <button
            type="button"
            onClick={() => setShowRef((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 border rounded-lg text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 cursor-pointer ${
              showRef
                ? 'bg-[#FAF1DF] border-[#E0C085] text-[#8B5A0E]'
                : 'bg-white border-[#D9E0E7] text-[#4B5868] hover:text-[#141B24]'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>{showRef ? t.hideReference : t.referencePhoto}</span>
          </button>
        )}
      </div>

      {/* Camera preset buttons (top-end corner, shrink-0 so they never collide with controls) */}
      <div className="hidden sm:flex shrink-0 items-center gap-1 p-1 bg-white border border-[#D9E0E7] rounded-lg shadow-xs pointer-events-auto">
        {(['iso', 'front', 'side', 'top'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => viewPreset(p)}
            className="px-2 py-1 text-[11px] font-mono font-medium text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7] rounded-md uppercase cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>
      </div>

      {/* User's attached reference photo card (when viewing Ramadan Train) */}
      {showRef && activeModelId === 'ramadan_train' && (
        <div className="hidden md:block absolute bottom-20 end-3 z-10 w-36 bg-white border border-[#D9E0E7] rounded-lg p-1.5 shadow-sm">
          <img
            src={REFERENCE_IMAGE_PATH}
            alt="صورة مرجعية لقطار الفانوس الاحتفالي"
            referrerPolicy="no-referrer"
            className="w-full h-36 object-cover rounded-md bg-[#111]"
          />
          <div className="pt-1 text-center text-[11px] font-semibold text-[#4B5868]">
            {t.referencePhoto}
          </div>
        </div>
      )}

      {/* Bottom compact dock + non-overlapping interaction hint */}
      <div className="absolute bottom-3 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-10 w-[min(560px,calc(100%-20px))] flex flex-col items-center gap-1.5 pointer-events-none">
        <div className="w-full bg-white border border-[#D9E0E7] rounded-lg px-3 sm:px-4 py-2.5 shadow-sm flex items-center gap-2.5 sm:gap-4 pointer-events-auto">
          <div className="flex items-center gap-1.5 sm:gap-2 text-xs font-semibold text-[#141B24] whitespace-nowrap shrink-0">
            <Layers className="w-3.5 h-3.5 text-[#136355]" />
            <span>{t.explodedLabel}</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={explodedAmount}
            onChange={(e) => onExplodedChange(Number(e.target.value))}
            aria-label={t.explodedLabel}
            className="cad-slider flex-1 min-w-0"
          />
          <span className="font-mono text-xs tabular-nums text-[#4B5868] w-9 text-center shrink-0">
            {Math.round(explodedAmount * 100)}%
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#667587] bg-white/85 px-2.5 py-0.5 rounded">
          <Eye className="w-3 h-3" />
          <span>{t.rotateHint}</span>
        </div>
      </div>
    </div>
  );
}
