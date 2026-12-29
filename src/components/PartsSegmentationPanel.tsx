import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Scissors, Boxes, Download, RotateCcw, Eye, EyeOff } from 'lucide-react';
import type {
  CutSurfaceMode,
  KeyShapeType,
  Language,
  PackedMesh,
  SegmentedPart,
  SliceAxis,
} from '../types/slicer';
import {
  buildCutPlane,
  cutPackedMeshByPlane,
  extractConnectedComponents,
  type PlaneCutParams,
} from '../utils/segmenter';
import { exportPackedMeshToBinarySTL } from '../utils/stlExporter';
import { triggerFileDownload } from '../utils/exporters';
import { buildDisplayGroupFromPackedMesh } from '../utils/meshLoader';
import { disposeObject3D } from '../utils/proceduralModels';
import { I18N } from '../utils/i18n';

interface PartsSegmentationPanelProps {
  modelName: string;
  packedMesh: PackedMesh;
  parts: SegmentedPart[];
  onPartsChange: (parts: SegmentedPart[]) => void;
  groundToZ0: boolean;
  lang: Language;
}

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

export function PartsSegmentationPanel({
  modelName,
  packedMesh,
  parts,
  onPartsChange,
  groundToZ0,
  lang,
}: PartsSegmentationPanelProps) {
  const t = I18N[lang];
  const mountRef = useRef<HTMLDivElement | null>(null);
  const partsHolderRef = useRef<THREE.Group | null>(null);
  const planeMeshRef = useRef<THREE.Mesh | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const [cutParams, setCutParams] = useState<PlaneCutParams>({
    axis: 'Y',
    offsetPct: 0.55,
    tiltADeg: 0,
    tiltBDeg: 0,
    cutMode: 'plane',
    splineAmpMm: 22,
    splineFreq: 0.025,
    addPeg: true,
    keyType: 'round',
    keyToleranceMm: 0.5,
    pegDiameterMm: 12,
    pegLengthMm: 22,
  });
  const [explodeParts, setExplodeParts] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);

  const safeBase = modelName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_') || 'Model';

  const activePlane = useMemo(
    () => buildCutPlane(packedMesh, cutParams),
    [packedMesh, cutParams]
  );

  // Mount Three.js preview canvas once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const w = Math.max(container.clientWidth, 300);
    const h = Math.max(container.clientHeight, 260);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xedf0f3);

    const camera = new THREE.PerspectiveCamera(38, w / h, 5, 20000);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xf1f5f9, 0xc7c2b9, 0.9));
    const key = new THREE.DirectionalLight(0xfff4e0, 1.7);
    key.position.set(-900, 1600, 1200);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xcde2f2, 0.7);
    rim.position.set(1000, 800, -1000);
    scene.add(rim);

    const maxDim = Math.max(
      packedMesh.bounds.size.x,
      packedMesh.bounds.size.y,
      packedMesh.bounds.size.z,
      200
    );
    const grid = new THREE.GridHelper(maxDim * 2.8, 24, 0xc2cbd4, 0xd8dfe6);
    scene.add(grid);

    const partsHolder = new THREE.Group();
    scene.add(partsHolder);
    partsHolderRef.current = partsHolder;

    // Translucent manual cutting plane guide
    const planeGeom = new THREE.PlaneGeometry(1, 1);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const planeMesh = new THREE.Mesh(planeGeom, planeMat);
    const planeBorder = new THREE.LineSegments(
      new THREE.EdgesGeometry(planeGeom),
      new THREE.LineBasicMaterial({ color: 0xb45309 })
    );
    planeMesh.add(planeBorder);
    scene.add(planeMesh);
    planeMeshRef.current = planeMesh;

    camera.position.set(-maxDim * 1.25, maxDim * 0.9, maxDim * 1.35);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, packedMesh.bounds.size.y * 0.45, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.update();
    controlsRef.current = controls;

    let disposed = false;
    let rafId = 0;
    const requestRender = () => {
      if (disposed) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (disposed) return;
        controls.update();
        renderer.render(scene, camera);
      });
    };
    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nw = Math.max(entry.contentRect.width, 100);
        const nh = Math.max(entry.contentRect.height, 100);
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
        requestRender();
      }
    });
    ro.observe(container);

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      disposeObject3D(partsHolder);
      planeGeom.dispose();
      planeMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Update displayed 3D meshes (either whole packedMesh or segmented parts)
  useEffect(() => {
    const holder = partsHolderRef.current;
    if (!holder) return;
    while (holder.children.length > 0) {
      const ch = holder.children[0];
      disposeObject3D(ch);
      holder.remove(ch);
    }

    const displayList: Array<{
      mesh: PackedMesh;
      colorHex: string;
      visible: boolean;
      id: string;
    }> =
      parts.length > 0
        ? parts
        : [{ mesh: packedMesh, colorHex: '#136355', visible: true, id: 'whole' }];

    const overallCenter = packedMesh.bounds.center;
    displayList.forEach((p, idx) => {
      if (!p.visible || p.mesh.triangleCount === 0) return;
      const { group } = buildDisplayGroupFromPackedMesh(p.mesh, p.id);
      const isSelected = p.id === selectedPartId;
      group.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.material = new THREE.MeshStandardMaterial({
            color: new THREE.Color(isSelected ? '#C2882A' : p.colorHex),
            roughness: 0.56,
            metalness: 0.08,
            side: THREE.DoubleSide,
          });
        }
      });

      if (parts.length > 1 && explodeParts > 0.005) {
        const pc = p.mesh.bounds.center;
        const dx = pc.x - overallCenter.x;
        const dy = pc.y - overallCenter.y;
        const dz = pc.z - overallCenter.z;
        const dLen = Math.hypot(dx, dy, dz);
        const maxDim = Math.max(
          packedMesh.bounds.size.x,
          packedMesh.bounds.size.y,
          packedMesh.bounds.size.z,
          100
        );
        const push = maxDim * 0.4 * explodeParts;
        if (dLen > 1) {
          group.position.set((dx / dLen) * push, (dy / dLen) * push, (dz / dLen) * push);
        } else {
          group.position.y = (idx - (parts.length - 1) * 0.5) * push * 0.5;
        }
      }
      holder.add(group);
    });

    requestRenderRef.current?.();
  }, [packedMesh, parts, explodeParts, selectedPartId]);

  // Update translucent cutting plane transform
  useEffect(() => {
    const planeMesh = planeMeshRef.current;
    if (!planeMesh) return;
    const sz = packedMesh.bounds.size;
    const maxDim = Math.max(sz.x, sz.y, sz.z, 120) * 1.25;
    planeMesh.scale.set(maxDim, maxDim, 1);
    planeMesh.position.set(activePlane.point.x, activePlane.point.y, activePlane.point.z);
    const nVec = new THREE.Vector3(activePlane.normal.x, activePlane.normal.y, activePlane.normal.z);
    planeMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nVec);
    requestRenderRef.current?.();
  }, [activePlane, packedMesh]);

  const handleAutoSplitConnected = () => {
    const extracted = extractConnectedComponents(packedMesh, safeBase, 48);
    onPartsChange(extracted);
    setSelectedPartId(extracted[0]?.id ?? null);
    setStatusMsg(
      lang === 'ar'
        ? `تم فصل ${extracted.length} جزءاً تلقائياً.`
        : `Separated ${extracted.length} connected component(s).`
    );
  };

  const handleManualPlaneCut = () => {
    const target = selectedPartId
      ? parts.find((p) => p.id === selectedPartId)
      : null;
    const sourceMesh = target ? target.mesh : packedMesh;
    const res = cutPackedMeshByPlane(sourceMesh, cutParams, target ? target.name : safeBase);

    if (res.upper.mesh.triangleCount === 0 || res.lower.mesh.triangleCount === 0) {
      setStatusMsg(
        lang === 'ar'
          ? 'مستوى القطع خارج المجسم. حرّك شريط موضع القطع وحاول مجدداً.'
          : 'Cutting plane missed the mesh. Adjust cut position and retry.'
      );
      return;
    }

    if (target) {
      const next = parts.flatMap((p) =>
        p.id === target.id ? [res.lower, res.upper] : [p]
      );
      onPartsChange(next);
    } else {
      onPartsChange([res.lower, res.upper]);
    }
    setExplodeParts((v) => (v < 0.25 ? 0.35 : v));
    setSelectedPartId(res.lower.id);
    setStatusMsg(
      lang === 'ar'
        ? `تم القص وإغلاق السطحين (${res.cutEdgeCount} حافة قطع)${cutParams.addPeg ? ' مع إضافة تعشيقة تثبيت.' : '.'}`
        : `Cut & capped both halves (${res.cutEdgeCount} seam edges)${cutParams.addPeg ? ' with alignment peg.' : '.'}`
    );
  };

  const handleDownloadPart = (part: SegmentedPart) => {
    const buf = exportPackedMeshToBinarySTL(part.mesh, part.name, groundToZ0);
    triggerFileDownload(new Blob([buf], { type: 'application/octet-stream' }), `${part.name}.stl`, 'application/octet-stream');
  };

  return (
    <div className="h-full flex flex-col lg:flex-row bg-[#F3F5F7] overflow-hidden">
      {/* Left/Start Controls Panel */}
      <aside className="w-full lg:w-[370px] shrink-0 bg-white border-e border-[#D9E0E7] overflow-y-auto thin-scroll p-4 space-y-5">
        <div>
          <h1 className="text-base font-bold text-[#141B24]">{t.partsTitle}</h1>
          <p className="text-xs text-[#4B5868] mt-1 leading-relaxed">{t.partsSubtitle}</p>
        </div>

        {/* 1. Connected Components Separation */}
        <section className="rounded-lg border border-[#D9E0E7] bg-[#F8FAFB] p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#141B24]">
            <Boxes className="w-4 h-4 text-[#136355]" />
            <span>{t.splitConnected}</span>
          </div>
          <button
            type="button"
            onClick={handleAutoSplitConnected}
            className="w-full px-3 py-2 text-xs font-semibold rounded-md bg-[#136355] text-white hover:bg-[#0E4D42] cursor-pointer"
          >
            {t.splitConnected}
          </button>
        </section>

        {/* 2. Manual Plane Cut */}
        <section className="rounded-lg border border-[#D9E0E7] bg-white p-3.5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-[#141B24]">
            <Scissors className="w-4 h-4 text-[#A67016]" />
            <span>{t.manualPlaneCut}</span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(['X', 'Y', 'Z'] as SliceAxis[]).map((ax) => (
              <button
                key={ax}
                type="button"
                onClick={() => setCutParams((p) => ({ ...p, axis: ax }))}
                className={`py-1.5 text-xs font-mono font-semibold rounded border cursor-pointer ${
                  cutParams.axis === ax
                    ? 'border-[#136355] bg-[#E5F2EF] text-[#0E4D42]'
                    : 'border-[#D9E0E7] bg-white text-[#4B5868]'
                }`}
              >
                {ax}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-[#4B5868]">
              <span>{t.cutOffset}</span>
              <span className="font-mono tabular-nums dir-ltr">{Math.round(cutParams.offsetPct * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.05}
              max={0.95}
              step={0.01}
              value={cutParams.offsetPct}
              onChange={(e) => setCutParams((p) => ({ ...p, offsetPct: Number(e.target.value) }))}
              className="cad-slider w-full"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <div className="flex justify-between text-[10px] text-[#667587] mb-1">
                <span>{t.tiltAngleA}</span>
                <span className="font-mono tabular-nums dir-ltr">{cutParams.tiltADeg}°</span>
              </div>
              <input
                type="range"
                min={-60}
                max={60}
                step={2}
                value={cutParams.tiltADeg}
                onChange={(e) => setCutParams((p) => ({ ...p, tiltADeg: Number(e.target.value) }))}
                className="cad-slider w-full"
              />
            </div>
            <div>
              <div className="flex justify-between text-[10px] text-[#667587] mb-1">
                <span>{t.tiltAngleB}</span>
                <span className="font-mono tabular-nums dir-ltr">{cutParams.tiltBDeg}°</span>
              </div>
              <input
                type="range"
                min={-60}
                max={60}
                step={2}
                value={cutParams.tiltBDeg}
                onChange={(e) => setCutParams((p) => ({ ...p, tiltBDeg: Number(e.target.value) }))}
                className="cad-slider w-full"
              />
            </div>
          </div>

          {/* Cut Surface Mode: Free Plane vs Spline Wave */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-[#667587]">{t.cutModeLabel}</div>
            <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#F3F5F7] rounded-md">
              {(['plane', 'spline'] as CutSurfaceMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setCutParams((p) => ({ ...p, cutMode: mode }))}
                  className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                    (cutParams.cutMode ?? 'plane') === mode
                      ? 'bg-white text-[#136355] shadow-xs'
                      : 'text-[#4B5868] hover:text-[#141B24]'
                  }`}
                >
                  {mode === 'plane' ? t.cutModePlane : t.cutModeSpline}
                </button>
              ))}
            </div>
          </div>

          {cutParams.cutMode === 'spline' && (
            <div className="grid grid-cols-2 gap-2.5 rounded-md border border-[#D9E0E7] bg-[#F8FAFB] p-2.5">
              <div>
                <div className="flex justify-between text-[10px] text-[#667587] mb-1">
                  <span>{t.splineAmpLabel}</span>
                  <span className="font-mono tabular-nums dir-ltr">{cutParams.splineAmpMm ?? 22}mm</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={1}
                  value={cutParams.splineAmpMm ?? 22}
                  onChange={(e) =>
                    setCutParams((p) => ({ ...p, splineAmpMm: Number(e.target.value) }))
                  }
                  className="cad-slider w-full"
                />
              </div>
              <div>
                <div className="flex justify-between text-[10px] text-[#667587] mb-1">
                  <span>{t.splineFreqLabel}</span>
                  <span className="font-mono tabular-nums dir-ltr">
                    {((cutParams.splineFreq ?? 0.025) * 1000).toFixed(0)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.008}
                  max={0.06}
                  step={0.002}
                  value={cutParams.splineFreq ?? 0.025}
                  onChange={(e) =>
                    setCutParams((p) => ({ ...p, splineFreq: Number(e.target.value) }))
                  }
                  className="cad-slider w-full"
                />
              </div>
            </div>
          )}

          {/* Alignment Key Shape (Round / Square / None) */}
          <div className="space-y-1 pt-1">
            <div className="text-[11px] font-medium text-[#667587]">{t.keyShapeLabel}</div>
            <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#F3F5F7] rounded-md">
              {(['round', 'square', 'none'] as KeyShapeType[]).map((kt) => (
                <button
                  key={kt}
                  type="button"
                  onClick={() =>
                    setCutParams((p) => ({ ...p, keyType: kt, addPeg: kt !== 'none' }))
                  }
                  className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                    (cutParams.keyType ?? 'round') === kt
                      ? 'bg-white text-[#136355] shadow-xs'
                      : 'text-[#4B5868] hover:text-[#141B24]'
                  }`}
                >
                  {kt === 'round' ? t.keyRound : kt === 'square' ? t.keySquare : t.keyNone}
                </button>
              ))}
            </div>
          </div>

          {cutParams.addPeg && (cutParams.keyType ?? 'round') !== 'none' && (
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#667587] mb-0.5">{t.pegDiameter} (mm)</label>
                <input
                  type="number"
                  min={4}
                  max={60}
                  value={cutParams.pegDiameterMm}
                  onChange={(e) =>
                    setCutParams((p) => ({ ...p, pegDiameterMm: Math.max(4, Number(e.target.value) || 10) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#667587] mb-0.5">{t.pegLength} (mm)</label>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={cutParams.pegLengthMm}
                  onChange={(e) =>
                    setCutParams((p) => ({ ...p, pegLengthMm: Math.max(5, Number(e.target.value) || 20) }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#667587] mb-0.5">{t.toleranceLabel} (mm)</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.1}
                  value={cutParams.keyToleranceMm ?? 0.5}
                  onChange={(e) =>
                    setCutParams((p) => ({
                      ...p,
                      keyToleranceMm: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                />
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={handleManualPlaneCut}
              className="flex-1 px-3 py-2 text-xs font-semibold rounded-md bg-[#A67016] text-white hover:bg-[#8A5B0E] cursor-pointer"
            >
              {t.applyCutBtn}
            </button>
            {parts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onPartsChange([]);
                  setSelectedPartId(null);
                  setExplodeParts(0);
                  setStatusMsg(null);
                }}
                title={t.resetPartsBtn}
                className="px-2.5 py-2 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white text-[#4B5868] hover:bg-[#F3F5F7] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </section>

        {statusMsg && (
          <div className="text-[11px] font-medium text-[#0E4D42] bg-[#E5F2EF] border border-[#136355]/20 rounded-md px-3 py-2">
            {statusMsg}
          </div>
        )}

        {/* 3. Segmented Parts List */}
        {parts.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-[#141B24]">
              <span>
                {lang === 'ar' ? 'الأجزاء الناتجة' : 'Generated Parts'} ({parts.length})
              </span>
              <span className="font-mono text-[10px] text-[#667587] dir-ltr">
                {Math.round(explodeParts * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={explodeParts}
              onChange={(e) => setExplodeParts(Number(e.target.value))}
              aria-label={t.explodedLabel}
              className="cad-slider w-full"
            />
            <div className="space-y-1.5 max-h-[260px] overflow-y-auto thin-scroll">
              {parts.map((p) => {
                const sz = p.mesh.bounds.size;
                const isSel = p.id === selectedPartId;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPartId(p.id)}
                    className={`rounded-md border p-2 flex items-center justify-between gap-2 cursor-pointer ${
                      isSel
                        ? 'border-[#A67016] bg-[#FAF1DF]/60'
                        : 'border-[#D9E0E7] bg-white hover:bg-[#F8FAFB]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-sm shrink-0"
                        style={{ backgroundColor: p.colorHex }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#141B24] truncate">{p.name}</div>
                        <div className="text-[10px] font-mono tabular-nums text-[#667587] dir-ltr">
                          {Math.round(sz.x)}×{Math.round(sz.z)}×{Math.round(sz.y)} mm ·{' '}
                          {p.mesh.triangleCount.toLocaleString()} tris
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          onPartsChange(
                            parts.map((it) => (it.id === p.id ? { ...it, visible: !it.visible } : it))
                          )
                        }
                        aria-label="Toggle part visibility"
                        className="p-1 rounded border border-[#D9E0E7] bg-white text-[#4B5868] cursor-pointer"
                      >
                        {p.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadPart(p)}
                        title={t.downloadPartStl}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#136355] text-white text-[10px] font-semibold cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>STL</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </aside>

      {/* Right/End 3D Interactive Plane Preview */}
      <div className="flex-1 min-h-[380px] relative bg-[#EDF0F3]">
        <div
          ref={mountRef}
          data-testid="parts-3d-canvas"
          className="w-full h-full cursor-grab active:cursor-grabbing"
        />
      </div>
    </div>
  );
}
