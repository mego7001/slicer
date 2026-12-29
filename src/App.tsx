import { useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Layers,
} from 'lucide-react';
import {
  MATERIAL_PRESETS,
  type AppStage,
  type BuiltinModelId,
  type HollowingSettings,
  type Language,
  type LastSlicePolicy,
  type MachiningSettings,
  type MaterialPreset,
  type NestingSettings,
  type PackedMesh,
  type ProcessMethod,
  type SegmentedPart,
  type SliceAxis,
  type SliceGeometryMode,
  type SlicePlanItem,
  type SliceVectorSettings,
  type SmoothingLevel,
  type StudioToolId,
  type Unit,
  type UploadProgressInfo,
  type Vec3,
  type ViewMode3D,
} from './types/slicer';
import { formatDim, I18N } from './utils/i18n';
import { buildProceduralModel, disposeObject3D } from './utils/proceduralModels';
import {
  buildDisplayGroupFromPackedMesh,
  loadUploaded3DFile,
  StlUploadError,
  trianglesToPackedMesh,
} from './utils/meshLoader';
import {
  analyzeMeshQuality,
  autoAlignToBed,
  normalizeRotationDeg,
  repairPackedMesh,
  rotatePackedMeshArbitrary,
  transformPackedMeshScaleAndAxisRotation,
} from './utils/meshQuality';
import { getCreaseAngleForSmoothing, smoothPackedMesh } from './utils/meshSmooth';
import {
  analyzeSliceUndercuts,
  findOptimalOrientation,
  resolveFlippedSliceIds,
} from './utils/undercutCheck';
import {
  buildUniformSlicePlan,
  compareAxesFromPackedMesh,
  computeAdaptivePlanFromPackedMesh,
  computeSlicesFromPackedMesh,
  mergeSliceWithNext,
  splitSliceInPlan,
} from './utils/slicingEngine';
import { nestSlicesOnSheets } from './utils/nestingEngine';
import {
  WORKFLOW_STAGES,
  getAvailableToolsForContext,
  getNextStage,
  getPrevStage,
  resolveActiveToolForStage,
} from './utils/workflowNav';
import { Viewport3D } from './components/Viewport3D';
import { StudioRailDrawer } from './components/StudioRailDrawer';
import { SliceManagerPanel } from './components/SliceManagerPanel';
import { PartsSegmentationPanel } from './components/PartsSegmentationPanel';
import { NestingSheetView } from './components/NestingSheetView';
import { ExportStudioPanel } from './components/ExportStudioPanel';

const STORAGE_KEY = 'maqta_prefs_v1';

interface SavedPrefs {
  lang?: Language;
  unit?: Unit;
  materialId?: string;
  autoSmoothOnUpload?: boolean;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedPrefs) : {};
  } catch {
    return {};
  }
}

const EMPTY_PACKED_MESH: PackedMesh = {
  positions: new Float32Array(0),
  triangleCount: 0,
  bounds: {
    min: { x: 0, y: 0, z: 0 },
    max: { x: 0, y: 0, z: 0 },
    size: { x: 0, y: 0, z: 0 },
    center: { x: 0, y: 0, z: 0 },
  },
};

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);
  const [lang, setLang] = useState<Language>(initialPrefs.lang === 'en' ? 'en' : 'ar');
  const [unit, setUnit] = useState<Unit>(
    initialPrefs.unit === 'cm' ? 'cm' : initialPrefs.unit === 'in' ? 'in' : 'mm'
  );

  // Sequential 4-stage workflow + Stage 2 Method selection
  const [activeStage, setActiveStage] = useState<AppStage>('model');
  const [processMethod, setProcessMethod] = useState<ProcessMethod>('slices');
  const [activeTool, setActiveTool] = useState<StudioToolId | null>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? null : 'upload'
  );
  const hasAutoSlicedOnMethodRef = useRef(false);

  // Model state (uses compact Float32Array PackedMesh for smooth 200 MB STL support!)
  const [activeModelId, setActiveModelId] = useState<BuiltinModelId | 'custom'>('ramadan_train');
  const [customModelName, setCustomModelName] = useState<string | null>(null);
  const [customModelMeta, setCustomModelMeta] = useState<{
    triangles: number;
    fileSizeBytes: number;
    isDecimated: boolean;
  } | null>(null);
  const [sourceGroup, setSourceGroup] = useState<THREE.Group | null>(null);
  const rawProceduralGroupRef = useRef<THREE.Group | null>(null);
  const [baseRawMesh, setBaseRawMesh] = useState<PackedMesh>(EMPTY_PACKED_MESH);
  const [spinAxis, setSpinAxis] = useState<SliceAxis>('Z');
  const [axisRotationDeg, setAxisRotationDeg] = useState<number>(0);
  const [smoothLevel, setSmoothLevel] = useState<SmoothingLevel>('off');
  const [autoSmoothOnUpload, setAutoSmoothOnUpload] = useState<boolean>(
    initialPrefs.autoSmoothOnUpload !== undefined ? Boolean(initialPrefs.autoSmoothOnUpload) : true
  );
  const [preserveSharpEdges, setPreserveSharpEdges] = useState<boolean>(false);
  const [previewPackedMesh, setPreviewPackedMesh] = useState<PackedMesh | undefined>(undefined);
  const [baseSizeMm, setBaseSizeMm] = useState<Vec3>({ x: 1400, y: 980, z: 720 });
  const [unrotatedTargetSize, setUnrotatedTargetSize] = useState<Vec3>({ x: 1400, y: 980, z: 720 });
  const [lockAspect, setLockAspect] = useState(true);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const captureSnapshotRef = useRef<(() => string | null) | null>(null);
  const lastSnapshotRef = useRef<string | null>(null);
  const [repairNotice, setRepairNotice] = useState<string | null>(null);
  const [orientationNote, setOrientationNote] = useState<string | null>(null);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [autoFlipForCurves, setAutoFlipForCurves] = useState(false);
  const [parts, setParts] = useState<SegmentedPart[]>([]);

  // Material & slicing parameters
  const initialMaterial =
    MATERIAL_PRESETS.find((m) => m.id === initialPrefs.materialId) ?? MATERIAL_PRESETS[0];
  const [materialPreset, setMaterialPreset] = useState<MaterialPreset>(initialMaterial);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ lang, unit, materialId: materialPreset.id, autoSmoothOnUpload })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [lang, unit, materialPreset.id, autoSmoothOnUpload]);

  const [globalThickness, setGlobalThickness] = useState<number>(initialMaterial.defaultThickness);
  const [lastSlicePolicy, setLastSlicePolicy] = useState<LastSlicePolicy>('merge');
  const [lastSliceMinMm, setLastSliceMinMm] = useState<number>(12);
  const [axis, setAxis] = useState<SliceAxis>('Y');
  const [sliceVector, setSliceVector] = useState<SliceVectorSettings>({
    mode: 'axis',
    tiltADeg: 0,
    tiltBDeg: 0,
  });
  const [hollowing, setHollowing] = useState<HollowingSettings>({
    enabled: false,
    wallThicknessMm: 28,
    ribSpacingMm: 160,
    ribThicknessMm: 18,
  });
  const [slicePlan, setSlicePlan] = useState<SlicePlanItem[]>(() =>
    buildUniformSlicePlan(980, initialMaterial.defaultThickness, 'merge', 12)
  );
  const [selectedSliceId, setSelectedSliceId] = useState<string | null>(null);

  // Viewport 3D controls (Stage 1 starts clean in solid inspection; Stage 2 transitions cleanly to sliced)
  const [viewMode, setViewMode] = useState<ViewMode3D>('solid');
  const [sliceGeometryMode, setSliceGeometryMode] = useState<SliceGeometryMode>(
    initialMaterial.defaultMode === 'laser' ? '2d_profile' : '3d_relief'
  );
  const [explodedAmount, setExplodedAmount] = useState(0);

  // Nesting & sheet size settings
  const [nestingSettings, setNestingSettings] = useState<NestingSettings>({
    sheetWidth: initialMaterial.sheetWidth,
    sheetLength: initialMaterial.sheetLength,
    marginMm: 15,
    spacingMm: Math.max(8, initialMaterial.kerfMm * 2),
    autoRotate: true,
    enableTiling: false,
  });

  // Machining & export settings
  const [machining, setMachining] = useState<MachiningSettings>({
    mode: initialMaterial.defaultMode,
    toolDiameterMm: initialMaterial.kerfMm,
    stepDownMm: initialMaterial.stepDown,
    feedRateMmMin: initialMaterial.feedRate,
    plungeRateMmMin: initialMaterial.plungeRate,
    spindleRpm: initialMaterial.spindleRpm,
    safeZMm: 15,
    tabsEnabled: true,
    tabCount: 4,
    tabWidthMm: 8,
    tabHeightMm: 3,
    dowelsEnabled: true,
    dowelType: 'cylindrical',
    dowelDiameterMm: 10,
    dowelDepthMm: 18,
    dowelEdgeMarginMm: 15,
    dowelToleranceMm: 0.4,
    dowelCount: 2,
    mortiseEnabled: false,
    mortiseWidthMm: 16,
    mortiseLengthMm: 42,
    mortiseDepthMm: 18,
    mortiseToleranceMm: 0.4,
    allowanceMm: 0,
    doubleSidedFrameEnabled: false,
    flipFrameMarginMm: 26,
    engraveLabels: true,
    engraveHiddenGlueFace: false,
    cutInnerFirst: true,
    exportGroundToZ0: true,
    laserPowerPct: 80,
    laserSpeedMmS: 15,
  });

  const t = I18N[lang];

  // Derive smoothed base mesh once per model/smoothing edit, then apply lossless 0-360° axis rotation
  const smoothOutput = useMemo(
    () =>
      smoothPackedMesh(baseRawMesh, {
        level: smoothLevel,
        preserveSharpEdges,
      }),
    [baseRawMesh, smoothLevel, preserveSharpEdges]
  );

  const rotatedState = useMemo(
    () =>
      transformPackedMeshScaleAndAxisRotation(
        smoothOutput.mesh,
        unrotatedTargetSize,
        spinAxis,
        -axisRotationDeg
      ),
    [smoothOutput.mesh, unrotatedTargetSize, spinAxis, axisRotationDeg]
  );
  const packedMesh = rotatedState.mesh;
  const targetSize = rotatedState.rotatedSize;
  const pivotShift = rotatedState.pivotShift;

  // Build initial/restored procedural model
  useEffect(() => {
    if (activeModelId === 'custom') return;
    const built = buildProceduralModel(activeModelId);
    if (rawProceduralGroupRef.current && rawProceduralGroupRef.current !== built.group) {
      disposeObject3D(rawProceduralGroupRef.current);
    }
    rawProceduralGroupRef.current = built.group;
    const builtMesh = trianglesToPackedMesh(built.triangles);
    setBaseRawMesh(builtMesh);
    setAxisRotationDeg(0);
    setSmoothLevel('off');
    setCustomModelMeta(null);
    setBaseSizeMm(built.defaultSizeMm);
    setUnrotatedTargetSize(built.defaultSizeMm);
    setUploadError(null);
    setRepairNotice(null);
    setParts([]);
    const axisLen =
      axis === 'X' ? built.defaultSizeMm.x : axis === 'Y' ? built.defaultSizeMm.y : built.defaultSizeMm.z;
    prevSyncedAxisSpanRef.current = axisLen;
    setSlicePlan(buildUniformSlicePlan(axisLen, globalThickness, lastSlicePolicy, lastSliceMinMm));
    setSelectedSliceId(null);
  }, [activeModelId]);

  // Synchronize stationary 3D display group & vertex-clustered preview mesh ONLY when base mesh or smoothing changes
  useEffect(() => {
    const baseMesh = smoothOutput.mesh;
    if (baseMesh.triangleCount === 0) return;
    if (activeModelId !== 'custom' && smoothLevel === 'off' && rawProceduralGroupRef.current) {
      const multiGroup = rawProceduralGroupRef.current;
      setSourceGroup((prev) => {
        if (prev && prev !== multiGroup && prev !== rawProceduralGroupRef.current) {
          disposeObject3D(prev);
        }
        return multiGroup;
      });
      setPreviewPackedMesh(baseMesh);
      return;
    }

    const label = activeModelId === 'custom' && customModelName ? customModelName : activeModelId;
    const smoothCreaseDeg =
      smoothLevel === 'off' ? undefined : getCreaseAngleForSmoothing(smoothLevel);
    const { group, isDecimated, previewMesh } = buildDisplayGroupFromPackedMesh(baseMesh, label, {
      smoothCreaseDeg,
    });
    setPreviewPackedMesh(previewMesh);
    setSourceGroup((prev) => {
      if (prev && prev !== rawProceduralGroupRef.current) disposeObject3D(prev);
      return group;
    });
    if (activeModelId === 'custom') {
      setCustomModelMeta((prevMeta) =>
        prevMeta
          ? {
              ...prevMeta,
              triangles: baseMesh.triangleCount,
              isDecimated,
            }
          : prevMeta
      );
    }
  }, [smoothOutput.mesh, smoothLevel, activeModelId, customModelName]);

  // Keep lightweight slicing-space preview mesh synced for instant 3D slab clipping during 0-360° rotation
  const slicingPreviewMesh = useMemo(() => {
    if (!previewPackedMesh || previewPackedMesh.triangleCount === 0) return packedMesh;
    if (normalizeRotationDeg(axisRotationDeg) < 1e-4) return previewPackedMesh;
    return transformPackedMeshScaleAndAxisRotation(
      previewPackedMesh,
      unrotatedTargetSize,
      spinAxis,
      -axisRotationDeg
    ).mesh;
  }, [previewPackedMesh, unrotatedTargetSize, spinAxis, axisRotationDeg, packedMesh]);

  // Automatically respan slice bands when rotated cut-plane projection height changes (e.g. spinAxis !== axis)
  const prevSyncedAxisSpanRef = useRef<number>(980);
  const currentAxisSpan = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
  useEffect(() => {
    if (currentAxisSpan <= 0) return;
    if (Math.abs(currentAxisSpan - prevSyncedAxisSpanRef.current) > 1.5) {
      prevSyncedAxisSpanRef.current = currentAxisSpan;
      setSlicePlan(buildUniformSlicePlan(currentAxisSpan, globalThickness, lastSlicePolicy, lastSliceMinMm));
      setSelectedSliceId(null);
    }
  }, [currentAxisSpan, globalThickness, lastSlicePolicy, lastSliceMinMm]);

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setUploadProgress(null);
    setUploadError(t.uploadCancelled);
  };

  const handleUploadFile = async (file: File) => {
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploadError(null);
    setUploadProgress({
      fileName: file.name,
      stage: 'reading',
      percent: 1,
      trianglesParsed: 0,
      bytesRead: 0,
      totalBytes: file.size,
    });

    try {
      const loaded = await loadUploaded3DFile(file, {
        signal: controller.signal,
        onProgress: (p) => {
          setUploadProgress({
            fileName: file.name,
            stage: p.stage,
            percent: p.percent,
            trianglesParsed: p.trianglesParsed,
            bytesRead: p.bytesRead,
            totalBytes: p.totalBytes,
          });
        },
      });
      if (controller.signal.aborted) return;

      disposeObject3D(loaded.group);
      if (rawProceduralGroupRef.current) {
        disposeObject3D(rawProceduralGroupRef.current);
        rawProceduralGroupRef.current = null;
      }
      setBaseRawMesh(loaded.packedMesh);
      setAxisRotationDeg(0);
      setSmoothLevel(autoSmoothOnUpload ? 'medium' : 'off');
      setCustomModelMeta({
        triangles: loaded.packedMesh.triangleCount,
        fileSizeBytes: loaded.fileSizeBytes,
        isDecimated: loaded.isDecimatedPreview,
      });
      setBaseSizeMm(loaded.defaultSizeMm);
      setUnrotatedTargetSize(loaded.defaultSizeMm);
      setCustomModelName(loaded.name);
      setActiveModelId('custom');
      setRepairNotice(null);
      setOrientationNote(null);
      setShowHeatmap(false);
      setExplodedAmount(0);
      setViewMode('solid');
      setParts([]);
      const axisLen =
        axis === 'X' ? loaded.defaultSizeMm.x : axis === 'Y' ? loaded.defaultSizeMm.y : loaded.defaultSizeMm.z;
      const effectiveThickness =
        axisLen < globalThickness * 2.5
          ? Math.max(2, Math.round(axisLen / 6))
          : globalThickness;
      if (effectiveThickness !== globalThickness) {
        setGlobalThickness(effectiveThickness);
      }
      prevSyncedAxisSpanRef.current = axisLen;
      setSlicePlan(buildUniformSlicePlan(axisLen, effectiveThickness, lastSlicePolicy, lastSliceMinMm));
      setSelectedSliceId(null);
      setActiveStage('model');
      setActiveTool(window.innerWidth >= 1024 ? 'upload' : null);
    } catch (err) {
      if (uploadAbortRef.current !== controller) return;
      console.error('[Maqta Upload Error]', err);
      if (err instanceof StlUploadError) {
        if (err.code === 'TOO_LARGE') {
          setUploadError(t.uploadTooLargeError);
        } else if (err.code === 'ABORTED') {
          setUploadError(t.uploadCancelled);
        } else {
          setUploadError(t.uploadError);
        }
      } else {
        setUploadError(t.uploadError);
      }
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
        setUploadProgress(null);
      }
    }
  };

  const handleSelectMaterial = (preset: MaterialPreset) => {
    setMaterialPreset(preset);
    setGlobalThickness(preset.defaultThickness);
    setNestingSettings((prev) => ({
      ...prev,
      sheetWidth: preset.sheetWidth,
      sheetLength: preset.sheetLength,
      spacingMm: Math.max(4, preset.kerfMm * 2),
    }));
    setMachining((prev) => ({
      ...prev,
      mode: preset.defaultMode,
      toolDiameterMm: preset.kerfMm,
      stepDownMm: preset.stepDown,
      feedRateMmMin: preset.feedRate,
      plungeRateMmMin: preset.plungeRate,
      spindleRpm: preset.spindleRpm,
    }));
    setSliceGeometryMode(preset.defaultMode === 'laser' ? '2d_profile' : '3d_relief');
    const axisLen = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    setSlicePlan(buildUniformSlicePlan(axisLen, preset.defaultThickness, lastSlicePolicy, lastSliceMinMm));
  };

  const applyMeshReplacement = (nextMesh: PackedMesh) => {
    if (rawProceduralGroupRef.current) {
      disposeObject3D(rawProceduralGroupRef.current);
      rawProceduralGroupRef.current = null;
    }
    setBaseRawMesh(nextMesh);
    setAxisRotationDeg(0);
    setParts([]);
    const maxOld = Math.max(targetSize.x, targetSize.y, targetSize.z, 1);
    const maxNew = Math.max(nextMesh.bounds.size.x, nextMesh.bounds.size.y, nextMesh.bounds.size.z, 1);
    const scaleFactor = maxOld / maxNew;
    const fittedSize: Vec3 = {
      x: Math.max(20, Math.round(nextMesh.bounds.size.x * scaleFactor)),
      y: Math.max(20, Math.round(nextMesh.bounds.size.y * scaleFactor)),
      z: Math.max(20, Math.round(nextMesh.bounds.size.z * scaleFactor)),
    };
    setBaseSizeMm(nextMesh.bounds.size);
    setUnrotatedTargetSize(fittedSize);
    const axisLen = axis === 'X' ? fittedSize.x : axis === 'Y' ? fittedSize.y : fittedSize.z;
    setSlicePlan(buildUniformSlicePlan(axisLen, globalThickness, lastSlicePolicy, lastSliceMinMm));
    setSelectedSliceId(null);
  };

  const handleAutoRepair = () => {
    if (baseRawMesh.triangleCount === 0) return;
    const repaired = repairPackedMesh(baseRawMesh);
    if (rawProceduralGroupRef.current) {
      disposeObject3D(rawProceduralGroupRef.current);
      rawProceduralGroupRef.current = null;
    }
    setBaseRawMesh(repaired.mesh);
    setParts([]);
    setRepairNotice(
      lang === 'ar'
        ? `${t.repairedMsg} (${repaired.removedDegenerate} تالف · ${repaired.removedDuplicates} مكرر · ${repaired.holesFilled} ${t.holesFilledLabel}${repaired.flippedWinding ? ' · تصحيح اتجاه' : ''})`
        : `${t.repairedMsg} (${repaired.removedDegenerate} deg, ${repaired.removedDuplicates} dup, ${repaired.holesFilled} ${t.holesFilledLabel}${repaired.flippedWinding ? ', flipped' : ''})`
    );
  };

  const handleAutoAlignToBed = () => {
    if (baseRawMesh.triangleCount === 0) return;
    const aligned = autoAlignToBed(baseRawMesh);
    applyMeshReplacement(aligned.mesh);
    setRepairNotice(lang === 'ar' ? 'تمت محاذاة أكبر قاعدة مسطحة مع الطاولة.' : 'Aligned largest base flat to bed.');
  };

  const handleFindBestOrientation = () => {
    if (packedMesh.triangleCount === 0) return;
    const rec = findOptimalOrientation(packedMesh, axis);
    if (Math.abs(rec.rotXDeg) > 0 || Math.abs(rec.rotYDeg) > 0) {
      const rotated = rotatePackedMeshArbitrary(packedMesh, rec.rotXDeg, rec.rotYDeg, 0);
      applyMeshReplacement(rotated);
    }
    setOrientationNote(
      lang === 'ar'
        ? `${t.bestOrientationApplied}: ${rec.beforeUndercutPct}% → ${rec.afterUndercutPct}% (تحسن ${rec.improvementPct}%)`
        : `${t.bestOrientationApplied}: ${rec.beforeUndercutPct}% → ${rec.afterUndercutPct}% (-${rec.improvementPct}%)`
    );
  };

  const handleRotateSlicingAxis = (targetAxis: SliceAxis) => {
    setAxis(targetAxis);
    setAxisRotationDeg(0);
    setSliceVector({ mode: 'axis', tiltADeg: 0, tiltBDeg: 0 });
    setShowHeatmap(false);
    const axisLen =
      targetAxis === 'X'
        ? unrotatedTargetSize.x
        : targetAxis === 'Y'
          ? unrotatedTargetSize.y
          : unrotatedTargetSize.z;
    prevSyncedAxisSpanRef.current = axisLen;
    setSlicePlan(buildUniformSlicePlan(axisLen, globalThickness, lastSlicePolicy, lastSliceMinMm));
    setSelectedSliceId(null);
  };

  const handleLastSlicePolicyChange = (policy: LastSlicePolicy) => {
    setLastSlicePolicy(policy);
    const axisLen = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    prevSyncedAxisSpanRef.current = axisLen;
    setSlicePlan(buildUniformSlicePlan(axisLen, globalThickness, policy, lastSliceMinMm));
  };

  const handleLastSliceMinMmChange = (val: number) => {
    setLastSliceMinMm(val);
    const axisLen = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    prevSyncedAxisSpanRef.current = axisLen;
    setSlicePlan(buildUniformSlicePlan(axisLen, globalThickness, lastSlicePolicy, val));
  };

  const handleChangeTargetDim = (key: 'x' | 'y' | 'z', valMm: number) => {
    const safeVal = Math.max(20, Math.min(10000, Math.round(valMm)));
    setUnrotatedTargetSize((prev) => {
      if (lockAspect && baseSizeMm[key] > 0.01) {
        const ratio = safeVal / baseSizeMm[key];
        return {
          x: Math.max(20, Math.round(baseSizeMm.x * ratio)),
          y: Math.max(20, Math.round(baseSizeMm.y * ratio)),
          z: Math.max(20, Math.round(baseSizeMm.z * ratio)),
        };
      }
      return { ...prev, [key]: safeVal };
    });
  };

  const handleResetTargetSize = () => {
    setAxisRotationDeg(0);
    setUnrotatedTargetSize(baseSizeMm);
    const nextAxisLen = axis === 'X' ? baseSizeMm.x : axis === 'Y' ? baseSizeMm.y : baseSizeMm.z;
    prevSyncedAxisSpanRef.current = nextAxisLen;
    setSlicePlan(buildUniformSlicePlan(nextAxisLen, globalThickness, lastSlicePolicy, lastSliceMinMm));
  };

  const handleApplyPresetThickness = (val: number) => {
    setGlobalThickness(val);
    const axisLen = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    setSlicePlan(buildUniformSlicePlan(axisLen, val, lastSlicePolicy, lastSliceMinMm));
  };

  const handleApplyUniformThickness = () => {
    const axisLen = axis === 'X' ? targetSize.x : axis === 'Y' ? targetSize.y : targetSize.z;
    setSlicePlan(buildUniformSlicePlan(axisLen, globalThickness, lastSlicePolicy, lastSliceMinMm));
  };

  const handleApplyAdaptiveThickness = () => {
    const plan = computeAdaptivePlanFromPackedMesh(
      packedMesh,
      targetSize,
      axis,
      materialPreset.availableThicknesses
    );
    if (plan.length > 0) {
      setSlicePlan(plan);
    }
  };

  // Compute exact 3D-to-2D slices in a single pass
  const rawSlices = useMemo(
    () =>
      computeSlicesFromPackedMesh(
        packedMesh,
        targetSize,
        axis,
        slicePlan,
        nestingSettings.sheetWidth,
        nestingSettings.sheetLength,
        machining.dowelsEnabled ? machining.dowelDiameterMm : 0,
        machining.dowelCount,
        machining.dowelEdgeMarginMm,
        {
          sliceVector,
          machining,
          hollowing,
        }
      ),
    [
      packedMesh,
      targetSize,
      axis,
      slicePlan,
      nestingSettings.sheetWidth,
      nestingSettings.sheetLength,
      machining,
      sliceVector,
      hollowing,
    ]
  );

  const meshQuality = useMemo(() => analyzeMeshQuality(baseRawMesh), [baseRawMesh]);
  const undercuts = useMemo(
    () => analyzeSliceUndercuts(rawSlices, packedMesh, targetSize, axis),
    [rawSlices, packedMesh, targetSize, axis]
  );
  const flippedSliceIds = useMemo(
    () => resolveFlippedSliceIds(rawSlices, slicePlan, undercuts, autoFlipForCurves),
    [rawSlices, slicePlan, undercuts, autoFlipForCurves]
  );
  const slices = useMemo(
    () =>
      rawSlices.map((s) => ({
        ...s,
        flippedOnMachine: flippedSliceIds.has(s.id),
      })),
    [rawSlices, flippedSliceIds]
  );

  const recommendedFlipCount = useMemo(
    () => Object.values(undercuts).filter((u) => u.recommendFlip).length,
    [undercuts]
  );

  const avgHollowSavingsPct = useMemo(() => {
    if (slices.length === 0) return 0;
    return slices.reduce((sum, s) => sum + (s.hollowSavingsPct ?? 0), 0) / slices.length;
  }, [slices]);

  const axisComparison = useMemo(
    () =>
      compareAxesFromPackedMesh(
        packedMesh,
        targetSize,
        globalThickness,
        nestingSettings.sheetWidth,
        nestingSettings.sheetLength
      ),
    [packedMesh, targetSize, globalThickness, nestingSettings.sheetWidth, nestingSettings.sheetLength]
  );

  const nesting = useMemo(
    () => nestSlicesOnSheets(slices, nestingSettings),
    [slices, nestingSettings]
  );

  const modelDisplayName =
    activeModelId === 'custom' && customModelName
      ? customModelName
      : t.models[activeModelId === 'custom' ? 'ramadan_train' : activeModelId];

  const handleUpdateSliceThickness = (index: number, newThickness: number) => {
    setSlicePlan((prev) =>
      prev.map((item, i) => (i === index ? { ...item, thickness: newThickness } : item))
    );
  };

  const handleToggleSliceEnabled = (index: number) => {
    setSlicePlan((prev) =>
      prev.map((item, i) => (i === index ? { ...item, enabled: !item.enabled } : item))
    );
  };

  const handleEnableAllSlices = () => {
    setSlicePlan((prev) => prev.map((item) => ({ ...item, enabled: true })));
  };

  const handleSplitSlice = (index: number) => {
    setSlicePlan((prev) => splitSliceInPlan(prev, index));
  };

  const handleMergeSlice = (index: number) => {
    setSlicePlan((prev) => mergeSliceWithNext(prev, index));
  };

  const handleToggleSliceFlip = (index: number) => {
    setSlicePlan((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        const currentlyFlipped = flippedSliceIds.has(item.id);
        return {
          ...item,
          flipMode: currentlyFlipped ? 'normal' : 'flipped',
        };
      })
    );
  };

  const handleResetSliceFlipOverrides = () => {
    setSlicePlan((prev) => prev.map((item) => ({ ...item, flipMode: 'auto' })));
  };

  const handleStageChange = (nextStage: AppStage) => {
    if (
      (activeStage === 'model' || (activeStage === 'method' && processMethod === 'slices')) &&
      captureSnapshotRef.current
    ) {
      const snap = captureSnapshotRef.current();
      if (snap) lastSnapshotRef.current = snap;
    }

    setActiveStage(nextStage);
    const isDesktop = typeof window === 'undefined' || window.innerWidth >= 1024;
    if (!isDesktop) {
      setActiveTool(null);
    } else {
      setActiveTool((prev) => resolveActiveToolForStage(nextStage, processMethod, prev));
    }

    if (nextStage === 'method' && processMethod === 'slices' && !hasAutoSlicedOnMethodRef.current) {
      hasAutoSlicedOnMethodRef.current = true;
      if (viewMode === 'solid') {
        setViewMode('sliced');
      }
    }
  };

  const handleMethodChange = (nextMethod: ProcessMethod) => {
    setProcessMethod(nextMethod);
    setShowHeatmap(false);
    const isDesktop = typeof window === 'undefined' || window.innerWidth >= 1024;
    if (!isDesktop) {
      setActiveTool(null);
    } else {
      setActiveTool((prev) => resolveActiveToolForStage('method', nextMethod, prev));
    }
    if (nextMethod === 'slices' && viewMode === 'solid') {
      setViewMode('sliced');
    }
  };

  const availableTools = getAvailableToolsForContext(activeStage, processMethod);
  const show3DViewport =
    activeStage === 'model' ||
    (activeStage === 'method' && processMethod === 'slices' && activeTool !== 'slices_table');

  const unitLabel = unit === 'cm' ? t.unitCm : unit === 'in' ? t.unitIn : t.unitMm;
  const prevStage = getPrevStage(activeStage);
  const nextStage = getNextStage(activeStage);
  const nextStageLabel =
    nextStage === 'method'
      ? t.stages.nextToMethod
      : nextStage === 'nesting'
        ? t.stages.nextToNesting
        : nextStage === 'export'
          ? t.stages.nextToExport
          : null;

  return (
    <div className="h-screen flex flex-col bg-[#F3F5F7] text-[#141B24] overflow-hidden">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 bg-white border-b border-[#D9E0E7] px-4 md:px-6 flex items-center justify-between gap-4 z-30">
        {/* Zone 1: Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            handleStageChange('model');
          }}
          className="text-lg font-bold tracking-tight text-[#136355] whitespace-nowrap shrink-0"
        >
          {t.brand}
        </a>

        {/* Zone 2: 4-Stage Guided Sequential Pipeline Navigation */}
        <nav
          className="flex items-center gap-1 sm:gap-5 overflow-x-auto no-scrollbar"
          aria-label="Workflow Stages"
        >
          {WORKFLOW_STAGES.map((stage, idx) => {
            const active = activeStage === stage;
            const completed = WORKFLOW_STAGES.indexOf(activeStage) > idx;
            const shortMethodLabel = lang === 'ar' ? 'الطريقة' : 'Method';
            return (
              <button
                key={stage}
                type="button"
                data-testid={`stage-tab-${stage}`}
                onClick={() => handleStageChange(stage)}
                className={`relative flex items-center gap-1.5 sm:gap-2 px-1 sm:px-1.5 py-2 text-[11px] sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-[#136355]'
                    : completed
                      ? 'text-[#141B24] hover:text-[#136355]'
                      : 'text-[#667587] hover:text-[#141B24]'
                }`}
              >
                <span
                  className={`w-4 h-4 sm:w-5 sm:h-5 rounded-full text-[10px] sm:text-[11px] font-mono tabular-nums font-bold inline-flex items-center justify-center ${
                    active
                      ? 'bg-[#136355] text-white'
                      : completed
                        ? 'bg-[#E5F2EF] text-[#136355]'
                        : 'bg-[#EAEFF3] text-[#4B5868]'
                  }`}
                >
                  {idx + 1}
                </span>
                {stage === 'method' ? (
                  <>
                    <span className="sm:hidden">{shortMethodLabel}</span>
                    <span className="hidden sm:inline">{t.tabs[stage]}</span>
                  </>
                ) : (
                  <span>{t.tabs[stage]}</span>
                )}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-1 bottom-0 h-0.5 bg-[#136355] rounded-full"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => handleStageChange('export')}
            className="hidden sm:inline-flex px-4 py-2 text-xs font-semibold rounded-md bg-[#136355] text-white hover:bg-[#0E4D42] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.primaryExportCta}
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <main className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
        {/* Stage 2 Method Bar (Slices vs Parts choice) */}
        {activeStage === 'method' && (
          <div className="shrink-0 bg-white border-b border-[#D9E0E7] px-4 py-2 flex flex-wrap items-center justify-between gap-3 z-20">
            <div
              className="flex items-center gap-1 p-1 bg-[#F3F5F7] rounded-lg"
              role="group"
              aria-label={t.tabs.method}
            >
              <button
                type="button"
                data-testid="method-btn-slices"
                aria-pressed={processMethod === 'slices'}
                onClick={() => handleMethodChange('slices')}
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  processMethod === 'slices'
                    ? 'bg-white text-[#136355] shadow-xs'
                    : 'text-[#4B5868] hover:text-[#141B24]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{t.methods.slicesTitle}</span>
              </button>
              <button
                type="button"
                data-testid="method-btn-parts"
                aria-pressed={processMethod === 'parts'}
                onClick={() => handleMethodChange('parts')}
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  processMethod === 'parts'
                    ? 'bg-white text-[#136355] shadow-xs'
                    : 'text-[#4B5868] hover:text-[#141B24]'
                }`}
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>{t.methods.partsTitle}</span>
              </button>
            </div>

            <div className="hidden md:flex items-center gap-3 text-xs text-[#667587]">
              <span>
                {processMethod === 'slices' ? t.methods.slicesSubtitle : t.methods.partsSubtitle}
              </span>
              <span className="text-[#CBD5E1]">|</span>
              <span className="font-semibold text-[#141B24] truncate max-w-[220px]">
                {modelDisplayName}
              </span>
            </div>
          </div>
        )}

        {/* Active Stage Content */}
        <div className="flex-1 min-h-0 flex relative overflow-hidden">
          {/* Icon Rail + Contextual Drawer (Stages 1 and Stage 2 Slices) */}
          {availableTools.length > 0 && (
            <StudioRailDrawer
              lang={lang}
              onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
              unit={unit}
              onUnitChange={setUnit}
              availableTools={availableTools}
              activeTool={activeTool}
              onSelectTool={setActiveTool}
              activeModelId={activeModelId}
              modelDisplayName={modelDisplayName}
              customModelName={customModelName}
              customModelMeta={customModelMeta}
              onResetDefaultModel={() => setActiveModelId('ramadan_train')}
              onUploadFile={handleUploadFile}
              uploadProgress={uploadProgress}
              onCancelUpload={handleCancelUpload}
              uploadError={uploadError}
              materialPreset={materialPreset}
              onSelectMaterial={handleSelectMaterial}
              globalThickness={globalThickness}
              onGlobalThicknessChange={setGlobalThickness}
              onApplyPresetThickness={handleApplyPresetThickness}
              onApplyUniformThickness={handleApplyUniformThickness}
              onApplyAdaptiveThickness={handleApplyAdaptiveThickness}
              sliceGeometryMode={sliceGeometryMode}
              onSliceGeometryModeChange={(m) => {
                setShowHeatmap(false);
                setSliceGeometryMode(m);
              }}
              axis={axis}
              onAxisChange={handleRotateSlicingAxis}
              onRotateSlicingAxis={handleRotateSlicingAxis}
              spinAxis={spinAxis}
              onSpinAxisChange={setSpinAxis}
              axisRotationDeg={axisRotationDeg}
              onAxisRotationDegChange={setAxisRotationDeg}
              axisComparison={axisComparison}
              targetSize={unrotatedTargetSize}
              baseSizeMm={baseSizeMm}
              lockAspect={lockAspect}
              onToggleLockAspect={() => setLockAspect((v) => !v)}
              onChangeTargetDim={handleChangeTargetDim}
              onResetTargetSize={handleResetTargetSize}
              nesting={nesting}
              sliceCount={slices.length}
              meshQuality={meshQuality}
              repairNotice={repairNotice}
              onAutoRepair={handleAutoRepair}
              onAutoAlignToBed={handleAutoAlignToBed}
              lastSlicePolicy={lastSlicePolicy}
              onLastSlicePolicyChange={handleLastSlicePolicyChange}
              lastSliceMinMm={lastSliceMinMm}
              onLastSliceMinMmChange={handleLastSliceMinMmChange}
              sliceVector={sliceVector}
              onSliceVectorChange={setSliceVector}
              allowanceMm={machining.allowanceMm}
              onAllowanceMmChange={(val) =>
                setMachining((prev) => ({ ...prev, allowanceMm: val }))
              }
              hollowing={hollowing}
              onHollowingChange={setHollowing}
              avgHollowSavingsPct={avgHollowSavingsPct}
              showHeatmap={showHeatmap}
              onToggleHeatmap={() => setShowHeatmap((v) => !v)}
              onFindBestOrientation={handleFindBestOrientation}
              orientationNote={orientationNote}
              autoFlipForCurves={autoFlipForCurves}
              onAutoFlipForCurvesChange={(checked) => {
                setAutoFlipForCurves(checked);
                handleResetSliceFlipOverrides();
              }}
              recommendedFlipCount={recommendedFlipCount}
              activeFlippedCount={flippedSliceIds.size}
              smoothLevel={smoothLevel}
              onSmoothLevelChange={setSmoothLevel}
              autoSmoothOnUpload={autoSmoothOnUpload}
              onAutoSmoothOnUploadChange={setAutoSmoothOnUpload}
              preserveSharpEdges={preserveSharpEdges}
              onPreserveSharpEdgesChange={setPreserveSharpEdges}
              smoothSharpnessInfo={{
                beforeDeg: smoothOutput.beforeSharpnessDeg,
                afterDeg: smoothOutput.afterSharpnessDeg,
                triangleCount: smoothOutput.mesh.triangleCount,
              }}
            />
          )}

          {/* Primary 3D Studio Viewport (kept mounted cleanly so WebGL context & snapshots never stall on stage switches) */}
          <div className={show3DViewport ? 'flex-1 min-w-0 h-full flex' : 'hidden'}>
            <Viewport3D
              sourceGroup={sourceGroup}
              packedMesh={packedMesh}
              previewPackedMesh={slicingPreviewMesh}
              unrotatedPreviewMesh={previewPackedMesh}
              targetSize={targetSize}
              unrotatedSize={unrotatedTargetSize}
              framingSize={unrotatedTargetSize}
              spinAxis={spinAxis}
              axisRotationDeg={axisRotationDeg}
              pivotShift={pivotShift}
              modelSessionKey={`${activeModelId}:${customModelName ?? ''}`}
              slices={slices}
              axis={axis}
              sliceVector={sliceVector}
              showHeatmap={showHeatmap}
              onExitHeatmap={() => setShowHeatmap(false)}
              materialPreset={materialPreset}
              selectedSliceId={selectedSliceId}
              onSelectSlice={(id) => setSelectedSliceId(id)}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              sliceGeometryMode={sliceGeometryMode}
              onSliceGeometryModeChange={setSliceGeometryMode}
              explodedAmount={explodedAmount}
              onExplodedChange={setExplodedAmount}
              lang={lang}
              activeModelId={activeModelId}
              smoothLevel={smoothLevel}
              uploadError={uploadError}
              onRegisterCaptureFn={(fn) => {
                captureSnapshotRef.current = fn;
              }}
            />
          </div>

          {activeStage === 'method' &&
            processMethod === 'slices' &&
            activeTool === 'slices_table' && (
              <div className="flex-1 min-w-0 h-full overflow-hidden">
                <SliceManagerPanel
                  slices={slices}
                  selectedSliceId={selectedSliceId}
                  onSelectSlice={(id) => setSelectedSliceId(id)}
                  onUpdateThickness={handleUpdateSliceThickness}
                  onToggleEnabled={handleToggleSliceEnabled}
                  onSplitSlice={handleSplitSlice}
                  onMergeSlice={handleMergeSlice}
                  onApplyUniform={handleApplyUniformThickness}
                  onApplyAdaptive={handleApplyAdaptiveThickness}
                  onEnableAll={handleEnableAllSlices}
                  autoFlipForCurves={autoFlipForCurves}
                  onAutoFlipForCurvesChange={(checked) => {
                    setAutoFlipForCurves(checked);
                    handleResetSliceFlipOverrides();
                  }}
                  onToggleSliceFlip={handleToggleSliceFlip}
                  recommendedFlipCount={recommendedFlipCount}
                  materialPreset={materialPreset}
                  unit={unit}
                  lang={lang}
                  globalThickness={globalThickness}
                  sheetWidth={nestingSettings.sheetWidth}
                  sheetLength={nestingSettings.sheetLength}
                  modelName={modelDisplayName}
                  axis={axis}
                  undercuts={undercuts}
                  groundToZ0={machining.exportGroundToZ0}
                  includeDowels={machining.dowelsEnabled}
                  dowelDepthMm={machining.dowelDepthMm}
                  sliceGeometryMode={sliceGeometryMode}
                  packedMesh={packedMesh}
                  targetSize={targetSize}
                />
              </div>
            )}

          {activeStage === 'method' && processMethod === 'parts' && (
            <div className="flex-1 min-w-0 h-full overflow-hidden">
              <PartsSegmentationPanel
                modelName={modelDisplayName}
                packedMesh={smoothOutput.mesh}
                parts={parts}
                onPartsChange={setParts}
                groundToZ0={machining.exportGroundToZ0}
                lang={lang}
              />
            </div>
          )}

          {activeStage === 'nesting' && (
            <div className="flex-1 min-w-0 h-full overflow-hidden">
              <NestingSheetView
                nesting={nesting}
                settings={nestingSettings}
                onChangeSettings={setNestingSettings}
                selectedSliceId={selectedSliceId}
                onSelectSlice={(id) => setSelectedSliceId(id)}
                unit={unit}
                lang={lang}
                showDowels={machining.dowelsEnabled}
              />
            </div>
          )}

          {activeStage === 'export' && (
            <div className="flex-1 min-w-0 h-full overflow-hidden">
              <ExportStudioPanel
                modelName={modelDisplayName}
                nesting={nesting}
                machining={machining}
                onChangeMachining={(next) => {
                  if (next.mode !== machining.mode) {
                    setSliceGeometryMode(next.mode === 'laser' ? '2d_profile' : '3d_relief');
                  }
                  setMachining(next);
                }}
                lang={lang}
                slices={slices}
                axis={axis}
                parts={parts}
                undercuts={undercuts}
                sliceGeometryMode={sliceGeometryMode}
                onSliceGeometryModeChange={setSliceGeometryMode}
                packedMesh={packedMesh}
                targetSize={targetSize}
                onCaptureExplodedSnapshot={() =>
                  captureSnapshotRef.current?.() ?? lastSnapshotRef.current
                }
              />
            </div>
          )}
        </div>
      </main>

      {/* Bottom Guided Workflow Footer & Unboxed Telemetry */}
      <footer className="h-11 shrink-0 bg-white border-t border-[#D9E0E7] px-4 md:px-6 flex items-center justify-between gap-4 z-20">
        {/* Unboxed tabular telemetry with crisp middot separators */}
        <div className="flex items-center gap-3 text-xs text-[#4B5868] min-w-0 overflow-hidden">
          <span
            className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 ${
              nesting.oversizedCount > 0 ? 'text-[#B91C1C]' : 'text-[#136355]'
            }`}
          >
            {nesting.oversizedCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {nesting.oversizedCount > 0 ? t.oversized : t.fitsSheet}
            </span>
          </span>

          <span className="hidden md:inline text-[#CBD5E1]">·</span>

          <span className="hidden md:inline whitespace-nowrap">
            {t.minSliceWidth}:{' '}
            <strong className="font-mono tabular-nums text-[#141B24] dir-ltr inline-block">
              {formatDim(nesting.overallMinWidth, unit)}×
              {formatDim(nesting.overallMinLength, unit)}
            </strong>{' '}
            {unitLabel}
          </span>

          <span className="hidden lg:inline text-[#CBD5E1]">·</span>

          <span className="hidden lg:inline whitespace-nowrap font-mono tabular-nums">
            {slices.length} {t.sliceCount} · {nesting.totalSheets} {t.estSheets} ·{' '}
            {nesting.wastePct.toFixed(0)}% {t.waste}
          </span>

          {(activeStage === 'nesting' ||
            activeStage === 'export' ||
            (activeStage === 'method' && processMethod === 'parts')) && (
            <>
              <span className="text-[#CBD5E1]">·</span>
              <button
                type="button"
                onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
                className="text-xs font-semibold text-[#136355] hover:underline whitespace-nowrap cursor-pointer"
              >
                {lang === 'ar' ? 'EN' : 'عربي'}
              </button>
            </>
          )}
        </div>

        {/* Guided Sequential Step Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {prevStage && (
            <button
              type="button"
              data-testid="step-prev-btn"
              onClick={() => handleStageChange(prevStage)}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white text-[#4B5868] hover:text-[#141B24] hover:bg-[#F3F5F7] whitespace-nowrap cursor-pointer"
            >
              {lang === 'ar' ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronLeft className="w-3.5 h-3.5" />
              )}
              <span>{t.stages.prevStep}</span>
            </button>
          )}

          {nextStage && nextStageLabel && (
            <button
              type="button"
              data-testid="step-next-btn"
              onClick={() => handleStageChange(nextStage)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-[#136355] text-white hover:bg-[#0E4D42] whitespace-nowrap cursor-pointer"
            >
              <span>{nextStageLabel}</span>
              {lang === 'ar' ? (
                <ChevronLeft className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
