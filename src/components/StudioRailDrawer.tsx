import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileBox,
  Flame,
  Layers,
  Lock,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Unlock,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  MATERIAL_PRESETS,
  type AxisAnalysis,
  type BuiltinModelId,
  type HollowingSettings,
  type Language,
  type LastSlicePolicy,
  type MaterialPreset,
  type MeshQualityReport,
  type NestingResult,
  type SliceAxis,
  type SliceGeometryMode,
  type SliceVectorSettings,
  type SmoothingLevel,
  type StudioToolId,
  type Unit,
  type UploadProgressInfo,
  type Vec3,
} from '../types/slicer';
import { formatDim, I18N, unitToMmFactor } from '../utils/i18n';

export interface StudioRailDrawerProps {
  lang: Language;
  onToggleLang: () => void;
  unit: Unit;
  onUnitChange: (u: Unit) => void;
  availableTools: StudioToolId[];
  activeTool: StudioToolId | null;
  onSelectTool: (tool: StudioToolId | null) => void;
  activeModelId: BuiltinModelId | 'custom';
  modelDisplayName: string;
  customModelName: string | null;
  customModelMeta: { triangles: number; fileSizeBytes: number; isDecimated: boolean } | null;
  onResetDefaultModel: () => void;
  onUploadFile: (file: File) => void;
  uploadProgress: UploadProgressInfo | null;
  onCancelUpload: () => void;
  uploadError: string | null;
  materialPreset: MaterialPreset;
  onSelectMaterial: (preset: MaterialPreset) => void;
  globalThickness: number;
  onGlobalThicknessChange: (val: number) => void;
  onApplyPresetThickness: (val: number) => void;
  onApplyUniformThickness: () => void;
  onApplyAdaptiveThickness: () => void;
  sliceGeometryMode: SliceGeometryMode;
  onSliceGeometryModeChange: (mode: SliceGeometryMode) => void;
  axis: SliceAxis;
  onAxisChange: (ax: SliceAxis) => void;
  onRotateSlicingAxis: (ax: SliceAxis) => void;
  spinAxis: SliceAxis;
  onSpinAxisChange: (ax: SliceAxis) => void;
  axisRotationDeg: number;
  onAxisRotationDegChange: (deg: number) => void;
  axisComparison: AxisAnalysis[];
  targetSize: Vec3;
  baseSizeMm?: Vec3;
  lockAspect: boolean;
  onToggleLockAspect: () => void;
  onChangeTargetDim: (key: 'x' | 'y' | 'z', valMm: number) => void;
  onResetTargetSize?: () => void;
  nesting: NestingResult;
  sliceCount: number;
  meshQuality: MeshQualityReport;
  repairNotice: string | null;
  onAutoRepair: () => void;
  onAutoAlignToBed: () => void;
  lastSlicePolicy: LastSlicePolicy;
  onLastSlicePolicyChange: (policy: LastSlicePolicy) => void;
  lastSliceMinMm: number;
  onLastSliceMinMmChange: (val: number) => void;
  sliceVector: SliceVectorSettings;
  onSliceVectorChange: (next: SliceVectorSettings) => void;
  allowanceMm: number;
  onAllowanceMmChange: (val: number) => void;
  hollowing: HollowingSettings;
  onHollowingChange: (next: HollowingSettings) => void;
  avgHollowSavingsPct: number;
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  onFindBestOrientation: () => void;
  orientationNote: string | null;
  autoFlipForCurves: boolean;
  onAutoFlipForCurvesChange: (checked: boolean) => void;
  recommendedFlipCount: number;
  activeFlippedCount: number;
  smoothLevel: SmoothingLevel;
  onSmoothLevelChange: (level: SmoothingLevel) => void;
  autoSmoothOnUpload: boolean;
  onAutoSmoothOnUploadChange: (checked: boolean) => void;
  preserveSharpEdges: boolean;
  onPreserveSharpEdgesChange: (checked: boolean) => void;
  smoothSharpnessInfo?: { beforeDeg: number; afterDeg: number; triangleCount: number };
}

const TOOL_ICONS: Record<StudioToolId, typeof Upload> = {
  upload: Upload,
  prep: Sparkles,
  slicing: Layers,
  thermal: Flame,
  slices_table: Table2,
};

export function StudioRailDrawer({
  lang,
  onToggleLang,
  unit,
  onUnitChange,
  availableTools,
  activeTool,
  onSelectTool,
  activeModelId,
  modelDisplayName,
  customModelName,
  customModelMeta,
  onResetDefaultModel,
  onUploadFile,
  uploadProgress,
  onCancelUpload,
  uploadError,
  materialPreset,
  onSelectMaterial,
  globalThickness,
  onGlobalThicknessChange,
  onApplyPresetThickness,
  onApplyUniformThickness,
  onApplyAdaptiveThickness,
  sliceGeometryMode,
  onSliceGeometryModeChange,
  axis,
  onAxisChange,
  onRotateSlicingAxis,
  spinAxis,
  onSpinAxisChange,
  axisRotationDeg,
  onAxisRotationDegChange,
  axisComparison,
  targetSize,
  baseSizeMm,
  lockAspect,
  onToggleLockAspect,
  onChangeTargetDim,
  onResetTargetSize,
  nesting,
  sliceCount,
  meshQuality,
  repairNotice,
  onAutoRepair,
  onAutoAlignToBed,
  lastSlicePolicy,
  onLastSlicePolicyChange,
  lastSliceMinMm,
  onLastSliceMinMmChange,
  sliceVector,
  onSliceVectorChange,
  allowanceMm,
  onAllowanceMmChange,
  hollowing,
  onHollowingChange,
  avgHollowSavingsPct,
  showHeatmap,
  onToggleHeatmap,
  onFindBestOrientation,
  orientationNote,
  autoFlipForCurves,
  onAutoFlipForCurvesChange,
  recommendedFlipCount,
  activeFlippedCount,
  smoothLevel,
  onSmoothLevelChange,
  autoSmoothOnUpload,
  onAutoSmoothOnUploadChange,
  preserveSharpEdges,
  onPreserveSharpEdgesChange,
  smoothSharpnessInfo,
}: StudioRailDrawerProps) {
  const t = I18N[lang];
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [draftAngleDeg, setDraftAngleDeg] = useState<number>(axisRotationDeg);
  const angleDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    setDraftAngleDeg(axisRotationDeg);
  }, [axisRotationDeg]);

  useEffect(
    () => () => {
      if (angleDebounceRef.current !== null) {
        window.clearTimeout(angleDebounceRef.current);
      }
    },
    []
  );

  const commitAxisRotationDeg = (rawDeg: number, immediate = false) => {
    const clamped = Math.max(0, Math.min(360, Math.round(rawDeg)));
    setDraftAngleDeg(clamped);
    if (angleDebounceRef.current !== null) {
      window.clearTimeout(angleDebounceRef.current);
      angleDebounceRef.current = null;
    }
    const isHeavy = (customModelMeta?.triangles ?? meshQuality.triangleCount) > 35_000;
    if (immediate || !isHeavy) {
      onAxisRotationDegChange(clamped);
    } else {
      angleDebounceRef.current = window.setTimeout(() => {
        onAxisRotationDegChange(clamped);
      }, 90);
    }
  };

  const unitFactor = unitToMmFactor(unit);
  const unitLabel = unit === 'cm' ? t.unitCm : unit === 'in' ? t.unitIn : t.unitMm;
  const step = unit === 'cm' ? 1 : unit === 'in' ? 0.5 : 10;

  const isDrawerVisible = activeTool !== null && activeTool !== 'slices_table';
  const isResizedFromBase =
    baseSizeMm !== undefined &&
    (Math.abs(targetSize.x - baseSizeMm.x) >= 1 ||
      Math.abs(targetSize.y - baseSizeMm.y) >= 1 ||
      Math.abs(targetSize.z - baseSizeMm.z) >= 1);

  const renderDimensionsEditor = (idPrefix: string) => (
    <section
      className="space-y-2.5"
      data-testid={`${idPrefix}-dimensions-editor`}
      aria-label={t.dimensionsSection}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-[#141B24]">{t.dimensionsSection}</h3>
        <div className="flex items-center gap-1.5">
          {isResizedFromBase && onResetTargetSize && (
            <button
              type="button"
              onClick={onResetTargetSize}
              title={lang === 'ar' ? 'استعادة الأبعاد الأصلية' : 'Reset original size'}
              className="text-[10px] font-semibold text-[#667587] hover:text-[#136355] underline cursor-pointer"
            >
              {lang === 'ar' ? 'الأصلي' : 'Reset'}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleLockAspect}
            aria-pressed={lockAspect}
            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border cursor-pointer ${
              lockAspect
                ? 'border-[#136355]/40 bg-[#E5F2EF] text-[#0E4D42]'
                : 'border-[#D9E0E7] bg-white text-[#667587]'
            }`}
          >
            {lockAspect ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            <span>{t.lockAspect}</span>
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-[#F3F5F7] p-0.5 rounded-md w-fit">
          {(['mm', 'cm', 'in'] as Unit[]).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => onUnitChange(u)}
              className={`px-2.5 py-0.5 text-[11px] font-semibold rounded cursor-pointer ${
                unit === u
                  ? 'bg-white text-[#136355] shadow-xs'
                  : 'text-[#4B5868] hover:text-[#141B24]'
              }`}
            >
              {u === 'mm' ? t.unitMm : u === 'cm' ? t.unitCm : t.unitIn}
            </button>
          ))}
        </div>
        {baseSizeMm && (
          <span className="text-[10px] font-mono tabular-nums text-[#667587] dir-ltr">
            {formatDim(baseSizeMm.x, unit)}×{formatDim(baseSizeMm.z, unit)}×
            {formatDim(baseSizeMm.y, unit)} {unitLabel}
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {(
          [
            { key: 'x', label: t.totalWidth },
            { key: 'z', label: t.totalDepth },
            { key: 'y', label: t.totalHeight },
          ] as const
        ).map(({ key, label }) => (
          <div key={key}>
            <label
              htmlFor={`${idPrefix}-dim-${key}`}
              className="block text-[10px] text-[#667587] mb-1 truncate"
            >
              {label} ({unitLabel})
            </label>
            <input
              id={`${idPrefix}-dim-${key}`}
              type="number"
              min={1}
              step={step}
              value={Number(
                (targetSize[key] / unitFactor).toFixed(unit === 'mm' ? 0 : 1)
              )}
              onChange={(e) => {
                const num = Number(e.target.value);
                if (Number.isFinite(num) && num * unitFactor >= 10) {
                  onChangeTargetDim(key, num * unitFactor);
                }
              }}
              className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md bg-white text-[#141B24] focus:outline-none focus:border-[#136355] dir-ltr"
            />
          </div>
        ))}
      </div>
    </section>
  );

  const renderAxisRotation360Control = (idPrefix: string) => {
    const isRotated = draftAngleDeg % 360 !== 0;
    return (
      <section
        className="rounded-lg border border-[#D9E0E7] bg-[#F8FAFB] p-3 space-y-2.5"
        data-testid={`${idPrefix}-rotate-360-section`}
        aria-label={t.rotate360Section}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#141B24] inline-flex items-center gap-1.5 min-w-0 flex-wrap">
            <RotateCw className="w-3.5 h-3.5 text-[#136355] shrink-0" />
            <span className="leading-snug">{t.rotate360Section}</span>
            <span dir="ltr" className="text-[11px] font-mono text-[#667587] whitespace-nowrap">
              (0°–360°)
            </span>
          </span>
          {isRotated && (
            <button
              type="button"
              onClick={() => commitAxisRotationDeg(0, true)}
              data-testid={`${idPrefix}-rotate-360-reset`}
              className="text-[10px] font-semibold text-[#136355] hover:underline shrink-0 cursor-pointer"
            >
              {t.rotate360Reset}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#667587]">{t.rotate360AxisTag}</span>
          <div className="flex items-center gap-1" role="group" aria-label={t.rotate360AxisTag}>
            {(['X', 'Y', 'Z'] as SliceAxis[]).map((ax) => {
              const active = spinAxis === ax;
              return (
                <button
                  key={ax}
                  type="button"
                  data-testid={`${idPrefix}-spin-axis-${ax}`}
                  onClick={() => onSpinAxisChange(ax)}
                  aria-pressed={active}
                  className={`px-2 py-0.5 text-[11px] font-mono font-bold rounded border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#136355] border-[#136355] text-white'
                      : 'border-[#D9E0E7] bg-white hover:bg-[#EAEFF3] text-[#141B24]'
                  }`}
                >
                  {ax}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <input
            id={`${idPrefix}-rotate-360-slider`}
            data-testid={`${idPrefix}-rotate-360-slider`}
            type="range"
            min={0}
            max={360}
            step={1}
            dir="ltr"
            value={draftAngleDeg}
            aria-label={t.rotate360Section}
            onChange={(e) => commitAxisRotationDeg(Number(e.target.value))}
            onPointerUp={(e) =>
              commitAxisRotationDeg(Number((e.target as HTMLInputElement).value), true)
            }
            onKeyUp={(e) =>
              commitAxisRotationDeg(Number((e.target as HTMLInputElement).value), true)
            }
            className="cad-slider flex-1 min-w-0"
          />
          <div className="flex items-center gap-1 shrink-0">
            <input
              id={`${idPrefix}-rotate-360-input`}
              data-testid={`${idPrefix}-rotate-360-input`}
              type="number"
              min={0}
              max={360}
              step={1}
              value={draftAngleDeg}
              aria-label={`${t.rotate360Section} (${spinAxis})`}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (Number.isFinite(val)) commitAxisRotationDeg(val, true);
              }}
              className="w-14 px-1.5 py-1 text-xs font-mono font-semibold tabular-nums text-center border border-[#D9E0E7] rounded bg-white text-[#141B24] focus:outline-none focus:border-[#136355] dir-ltr"
            />
            <span className="text-[11px] font-mono text-[#667587]">°</span>
          </div>
        </div>

        <div className="grid grid-cols-6 gap-1">
          {[0, 45, 90, 180, 270, 360].map((deg) => {
            const active = draftAngleDeg === deg;
            return (
              <button
                key={deg}
                type="button"
                onClick={() => commitAxisRotationDeg(deg, true)}
                className={`py-1 text-[10px] font-mono font-semibold rounded border transition-colors cursor-pointer dir-ltr ${
                  active
                    ? 'bg-[#136355] border-[#136355] text-white'
                    : 'bg-white border-[#D9E0E7] text-[#4B5868] hover:border-[#B8C4D0]'
                }`}
              >
                {deg}°
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[10px] text-[#4B5868] pt-1.5 border-t border-[#E4EAF0]">
          <span className="font-mono tabular-nums dir-ltr">
            {formatDim(nesting.overallMinWidth, unit)}×{formatDim(nesting.overallMinLength, unit)}{' '}
            {unitLabel}
          </span>
          <span className="font-mono tabular-nums">
            {nesting.totalSheets} {lang === 'ar' ? 'ألواح' : 'sheets'} ·{' '}
            {nesting.wastePct.toFixed(0)}% {t.waste}
          </span>
        </div>

        <p className="text-[10px] leading-snug text-[#667587]">{t.rotate360Hint}</p>
      </section>
    );
  };

  const handleRailClick = (toolId: StudioToolId) => {
    if (toolId === 'slices_table') {
      onSelectTool('slices_table');
      return;
    }
    onSelectTool(activeTool === toolId ? null : toolId);
  };

  return (
    <div className="flex h-full shrink-0 z-20">
      {/* Slim Vertical CAD Icon Rail */}
      <nav
        aria-label={lang === 'ar' ? 'أدوات الاستوديو' : 'Studio Tools'}
        className="relative z-30 w-[74px] shrink-0 bg-[#F8FAFB] border-e border-[#D9E0E7] flex flex-col items-center justify-between py-3 px-1.5"
      >
        <div className="w-full flex flex-col items-center gap-1.5">
          {availableTools.map((toolId) => {
            const Icon = TOOL_ICONS[toolId];
            const isActive = activeTool === toolId;
            const hasAlertBadge =
              (toolId === 'thermal' && (showHeatmap || axisRotationDeg % 360 !== 0)) ||
              (toolId === 'prep' && (smoothLevel !== 'off' || axisRotationDeg % 360 !== 0)) ||
              (toolId === 'slicing' && hollowing.enabled);

            return (
              <button
                key={toolId}
                type="button"
                data-testid={`rail-tool-${toolId}`}
                aria-pressed={isActive}
                onClick={() => handleRailClick(toolId)}
                className={`relative w-full py-2.5 px-1 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#136355] text-white'
                    : 'text-[#4B5868] hover:bg-[#EAEFF3] hover:text-[#141B24]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-[10px] font-semibold leading-tight text-center">
                  {t.railTools[toolId]}
                </span>
                {hasAlertBadge && !isActive && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#A67016] absolute top-1.5 end-1.5"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Bottom Utility Actions: Unit + Language Toggle */}
        <div className="w-full flex flex-col items-center gap-2 pt-3 border-t border-[#D9E0E7]">
          <button
            type="button"
            onClick={() =>
              onUnitChange(unit === 'mm' ? 'cm' : unit === 'cm' ? 'in' : 'mm')
            }
            title={lang === 'ar' ? 'تبديل وحدة القياس' : 'Switch unit'}
            className="w-full py-1.5 rounded-md border border-[#D9E0E7] bg-white hover:bg-[#EAEFF3] text-[11px] font-mono font-semibold text-[#141B24] cursor-pointer"
          >
            {unitLabel}
          </button>
          <button
            type="button"
            onClick={onToggleLang}
            className="w-full py-1.5 rounded-md text-[11px] font-semibold text-[#136355] hover:bg-[#E5F2EF] cursor-pointer"
          >
            {lang === 'ar' ? 'EN' : 'عربي'}
          </button>
        </div>
      </nav>

      {/* Mobile click-away backdrop when drawer overlays narrow screens */}
      {isDrawerVisible && activeTool && (
        <button
          type="button"
          aria-label={t.railTools.collapsePanel}
          onClick={() => onSelectTool(null)}
          className="lg:hidden fixed start-[74px] end-0 top-14 bottom-11 z-20 bg-black/25 cursor-pointer"
        />
      )}

      {/* Expandable Contextual Tool Drawer */}
      {isDrawerVisible && activeTool && (
        <aside
          data-testid={`tool-drawer-${activeTool}`}
          className="fixed top-14 bottom-11 start-[74px] lg:static lg:inset-auto z-30 w-[min(336px,calc(100vw-74px))] lg:h-full bg-white border-e border-[#D9E0E7] shadow-xl lg:shadow-none flex flex-col overflow-hidden"
        >
          {/* Drawer Header */}
          <div className="px-4 py-3 border-b border-[#E4EAF0] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {(() => {
                const ActiveIcon = TOOL_ICONS[activeTool];
                return <ActiveIcon className="w-4 h-4 text-[#136355] shrink-0" />;
              })()}
              <h2 className="text-sm font-bold text-[#141B24] truncate">
                {t.railTools[activeTool]}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onSelectTool(null)}
              aria-label={t.railTools.collapsePanel}
              title={t.railTools.collapsePanel}
              className="p-1 rounded-md text-[#667587] hover:text-[#141B24] hover:bg-[#F3F5F7] cursor-pointer"
            >
              {lang === 'ar' ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto thin-scroll p-4 space-y-5">
            {/* ==================== TOOL 1: FILE UPLOAD ==================== */}
            {activeTool === 'upload' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#141B24]">{t.uploadModel}</span>
                  <span className="font-mono text-[10px] text-[#667587]">
                    {t.supportedFormats}
                  </span>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".stl,.obj,.glb,.gltf,.STL,.OBJ,.GLB,.GLTF,model/stl,application/sla,application/octet-stream"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadFile(f);
                    e.target.value = '';
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) onUploadFile(f);
                  }}
                  className={`rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
                    isDraggingFile
                      ? 'border-[#136355] bg-[#E5F2EF]'
                      : 'border-[#C2CCD6] bg-[#F8FAFB] hover:border-[#136355]/60'
                  }`}
                >
                  {uploadProgress ? (
                    <div className="space-y-2.5 text-start" data-testid="upload-progress-bar">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#136355] truncate">
                          {uploadProgress.stage === 'indexing'
                            ? t.uploadIndexing
                            : t.uploadReading}
                        </span>
                        <button
                          type="button"
                          onClick={onCancelUpload}
                          aria-label={t.cancelUpload}
                          className="inline-flex items-center gap-0.5 text-[#B91C1C] hover:underline shrink-0 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{t.cancelUpload}</span>
                        </button>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#DCE4EC] overflow-hidden">
                        <div
                          className="h-full bg-[#136355] transition-all duration-150"
                          style={{ width: `${Math.max(3, uploadProgress.percent)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#4B5868] dir-ltr">
                        <span>{uploadProgress.percent}%</span>
                        <span>
                          {(uploadProgress.bytesRead / (1024 * 1024)).toFixed(1)} /{' '}
                          {(uploadProgress.totalBytes / (1024 * 1024)).toFixed(1)} MB
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="w-11 h-11 mx-auto rounded-lg bg-[#E5F2EF] text-[#136355] flex items-center justify-center">
                        <Upload className="w-5 h-5" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-[#141B24]">
                          {t.dropHint}
                        </p>
                        <p className="text-[11px] text-[#667587]">
                          {t.supportedFormats} · {t.uploadLimitHint}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-[#136355] hover:bg-[#0E4D42] text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{t.uploadModel}</span>
                      </button>
                    </div>
                  )}
                </div>

                {uploadError && (
                  <div
                    role="alert"
                    className="rounded-md bg-[#FCEAEA] border border-[#F3BABA] px-3 py-2 text-xs text-[#991B1B] font-medium"
                  >
                    {uploadError}
                  </div>
                )}

                {/* Active Loaded File Telemetry (Clean single-elevation summary) */}
                <div className="rounded-lg border border-[#D9E0E7] bg-[#F8FAFB] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileBox className="w-4 h-4 text-[#136355] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[10px] text-[#667587]">
                          {t.railTools.currentFileLabel}
                        </div>
                        <div className="text-xs font-bold text-[#141B24] truncate">
                          {activeModelId === 'custom' && customModelName
                            ? customModelName
                            : modelDisplayName}
                        </div>
                      </div>
                    </div>
                    {activeModelId === 'custom' && (
                      <button
                        type="button"
                        onClick={onResetDefaultModel}
                        className="text-[10px] font-semibold text-[#667587] hover:text-[#136355] underline shrink-0 cursor-pointer"
                      >
                        {t.railTools.loadDemoFallback}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E4EAF0] text-[11px]">
                    <div>
                      <span className="text-[#667587] block text-[10px]">
                        {t.meshTrianglesLabel}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-[#141B24] dir-ltr">
                        {(
                          customModelMeta?.triangles ?? meshQuality.triangleCount
                        ).toLocaleString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#667587] block text-[10px]">
                        {t.dimensionsSection}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-[#141B24] dir-ltr">
                        {formatDim(targetSize.x, unit)}×{formatDim(targetSize.z, unit)}×
                        {formatDim(targetSize.y, unit)} {unitLabel}
                      </span>
                    </div>
                  </div>

                  {customModelMeta?.isDecimated && (
                    <div className="text-[10px] text-[#0E4D42] font-medium pt-1">
                      {t.previewDecimatedNote}
                    </div>
                  )}
                </div>

                {/* Imported Model Dimensions Editor right inside Upload 3D Model drawer */}
                <div className="rounded-lg border border-[#D9E0E7] bg-white p-3.5">
                  {renderDimensionsEditor('upload')}
                </div>

                {/* Quick next nudge inside upload panel */}
                {availableTools.includes('prep') && (
                  <button
                    type="button"
                    onClick={() => onSelectTool('prep')}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-md border border-[#D9E0E7] bg-white hover:bg-[#F8FAFB] text-xs font-semibold text-[#141B24] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5 text-[#136355]" />
                      <span>{t.railTools.prep}</span>
                    </span>
                    {lang === 'ar' ? (
                      <ChevronLeft className="w-4 h-4 text-[#667587]" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[#667587]" />
                    )}
                  </button>
                )}
              </div>
            )}

            {/* ==================== TOOL 2: PREP, SIZE, SMOOTHING & MANIFOLD REPAIR ==================== */}
            {activeTool === 'prep' && (
              <div className="space-y-5">
                {/* Dimensions */}
                {renderDimensionsEditor('prep')}

                <hr className="border-[#E8EDF2]" />

                {/* Surface Smoothing */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[#141B24]">
                      <Sparkles className="w-3.5 h-3.5 text-[#136355]" />
                      <span>{t.smoothSection}</span>
                    </h3>
                    {smoothLevel !== 'off' && (
                      <span
                        data-testid="smooth-status-badge"
                        className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#E5F2EF] text-[#0E4D42]"
                      >
                        {smoothSharpnessInfo &&
                        smoothSharpnessInfo.beforeDeg > smoothSharpnessInfo.afterDeg
                          ? `${t.smoothActiveBadge} · ${Math.round(smoothSharpnessInfo.beforeDeg)}° → ${Math.round(smoothSharpnessInfo.afterDeg)}°`
                          : t.smoothActiveBadge}
                      </span>
                    )}
                  </div>

                  <div
                    className="grid grid-cols-4 gap-1 p-0.5 bg-[#EAEFF3] rounded-md"
                    role="group"
                    aria-label={t.smoothSection}
                  >
                    {(
                      [
                        { id: 'off', label: t.smoothOff },
                        { id: 'light', label: t.smoothLight },
                        { id: 'medium', label: t.smoothMedium },
                        { id: 'high', label: t.smoothHigh },
                      ] as const
                    ).map((opt) => {
                      const active = smoothLevel === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onSmoothLevelChange(opt.id)}
                          className={`py-1.5 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#136355] text-white shadow-xs'
                              : 'text-[#4B5868] hover:text-[#141B24]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5">
                    <label className="flex items-center justify-between gap-2 text-[11px] text-[#4B5868] cursor-pointer">
                      <span>{t.autoSmoothOnUpload}</span>
                      <input
                        type="checkbox"
                        checked={autoSmoothOnUpload}
                        onChange={(e) => onAutoSmoothOnUploadChange(e.target.checked)}
                        className="accent-[#136355] w-3.5 h-3.5 shrink-0"
                      />
                    </label>
                    {smoothLevel !== 'off' && (
                      <label className="flex items-center justify-between gap-2 text-[11px] text-[#4B5868] cursor-pointer">
                        <span>{t.preserveSharpEdges}</span>
                        <input
                          type="checkbox"
                          checked={preserveSharpEdges}
                          onChange={(e) => onPreserveSharpEdgesChange(e.target.checked)}
                          className="accent-[#136355] w-3.5 h-3.5 shrink-0"
                        />
                      </label>
                    )}
                  </div>

                  <p className="text-[11px] leading-snug text-[#667587]">{t.smoothHint}</p>
                </section>

                <hr className="border-[#E8EDF2]" />

                {/* Mesh Quality & Manifold Auto-Repair */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#141B24]">
                      <ShieldCheck className="w-4 h-4 text-[#136355]" />
                      <span>{t.qualitySection}</span>
                    </div>
                    <button
                      type="button"
                      onClick={onAutoRepair}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded border border-[#136355] bg-white text-[#136355] hover:bg-[#E5F2EF] cursor-pointer"
                    >
                      {t.autoRepair}
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-xs bg-[#F8FAFB] border border-[#E4EAF0] rounded-md px-3 py-2">
                    <span
                      className={`font-semibold inline-flex items-center gap-1.5 ${
                        meshQuality.isWatertight || meshQuality.sampledForSpeed
                          ? 'text-[#0E4D42]'
                          : 'text-[#A67016]'
                      }`}
                    >
                      {meshQuality.isWatertight || meshQuality.sampledForSpeed ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {meshQuality.isWatertight
                          ? t.watertightOk
                          : meshQuality.sampledForSpeed
                            ? t.qualityReadyLarge
                            : t.nonWatertight}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-[#667587] tabular-nums">
                      {meshQuality.componentCount} {t.componentsFound}
                    </span>
                  </div>

                  {(!meshQuality.isWatertight ||
                    meshQuality.invertedNormals ||
                    meshQuality.duplicateTriangles > 0 ||
                    meshQuality.isolatedVertices > 0) &&
                    !meshQuality.sampledForSpeed && (
                      <div className="text-[11px] text-[#667587] flex flex-wrap gap-x-2.5 gap-y-0.5">
                        {meshQuality.openEdges > 0 && (
                          <span>
                            {meshQuality.openEdges} {t.openEdgesLabel}
                          </span>
                        )}
                        {meshQuality.degenerateTriangles > 0 && (
                          <span>
                            {meshQuality.degenerateTriangles} {t.degenerateLabel}
                          </span>
                        )}
                        {meshQuality.duplicateTriangles > 0 && (
                          <span>
                            {meshQuality.duplicateTriangles} {t.duplicateLabel}
                          </span>
                        )}
                        {meshQuality.isolatedVertices > 0 && (
                          <span>
                            {meshQuality.isolatedVertices} {t.isolatedLabel}
                          </span>
                        )}
                        {meshQuality.invertedNormals && (
                          <span className="text-[#B91C1C] font-semibold">
                            {t.invertedNormalsLabel}
                          </span>
                        )}
                      </div>
                    )}

                  {repairNotice && (
                    <div className="text-[11px] font-semibold text-[#0E4D42] bg-[#E5F2EF] rounded-md px-2.5 py-1.5">
                      {repairNotice}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={onAutoAlignToBed}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white hover:bg-[#F8FAFB] text-[#141B24] cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5 text-[#136355]" />
                    <span>{t.autoAlignBed}</span>
                  </button>
                </section>

                <hr className="border-[#E8EDF2]" />

                {renderAxisRotation360Control('prep')}
              </div>
            )}

            {/* ==================== TOOL 3: SLICING, MATERIAL & HOLLOWING ==================== */}
            {activeTool === 'slicing' && (
              <div className="space-y-4">
                {/* 3D Carved (CNC) vs 2D Flat (Laser) */}
                <section className="space-y-1.5">
                  <div className="text-xs font-bold text-[#141B24]">{t.sliceModeLabel}</div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3F5F7] rounded-md">
                    <button
                      type="button"
                      onClick={() => onSliceGeometryModeChange('3d_relief')}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-semibold rounded cursor-pointer ${
                        sliceGeometryMode === '3d_relief'
                          ? 'bg-white text-[#136355] shadow-xs'
                          : 'text-[#4B5868] hover:text-[#141B24]'
                      }`}
                    >
                      <Box className="w-3.5 h-3.5" />
                      <span>{t.sliceMode3D}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSliceGeometryModeChange('2d_profile')}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-semibold rounded cursor-pointer ${
                        sliceGeometryMode === '2d_profile'
                          ? 'bg-white text-[#A67016] shadow-xs'
                          : 'text-[#4B5868] hover:text-[#141B24]'
                      }`}
                    >
                      <Square className="w-3 h-3" />
                      <span>{t.sliceMode2D}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[#667587] leading-snug">
                    {sliceGeometryMode === '3d_relief' ? t.sliceModeHint3D : t.sliceModeHint2D}
                  </p>
                </section>

                <hr className="border-[#E8EDF2]" />

                {/* Material & Thickness */}
                <section className="space-y-3">
                  <h3 className="text-xs font-bold text-[#141B24]">{t.materialSection}</h3>
                  <label className="sr-only" htmlFor="material-select">
                    {t.materialSection}
                  </label>
                  <select
                    id="material-select"
                    value={materialPreset.id}
                    onChange={(e) => {
                      const found = MATERIAL_PRESETS.find((m) => m.id === e.target.value);
                      if (found) onSelectMaterial(found);
                    }}
                    className="w-full px-3 py-2 text-xs font-medium bg-white border border-[#D9E0E7] rounded-md text-[#141B24] focus:outline-none focus:border-[#136355]"
                  >
                    {MATERIAL_PRESETS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {lang === 'ar' ? m.nameAr : m.nameEn}
                      </option>
                    ))}
                  </select>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="global-thickness" className="text-[#4B5868] font-medium">
                        {t.thicknessLabel} ({t.unitMm})
                      </label>
                      <span className="font-mono font-semibold tabular-nums text-[#141B24] dir-ltr inline-block">
                        {globalThickness} mm
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="global-thickness"
                        type="number"
                        min={2}
                        max={200}
                        step={1}
                        value={globalThickness}
                        onChange={(e) =>
                          onGlobalThicknessChange(Math.max(2, Number(e.target.value) || 2))
                        }
                        className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md focus:outline-none focus:border-[#136355] dir-ltr"
                      />
                      <button
                        type="button"
                        onClick={onApplyUniformThickness}
                        className="flex-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#136355] text-white hover:bg-[#0E4D42] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {t.applyToAll}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {materialPreset.availableThicknesses.map((tk) => (
                        <button
                          key={tk}
                          type="button"
                          onClick={() => onApplyPresetThickness(tk)}
                          className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border cursor-pointer ${
                            globalThickness === tk
                              ? 'border-[#136355] bg-[#E5F2EF] text-[#0E4D42] font-semibold'
                              : 'border-[#D9E0E7] bg-white text-[#4B5868] hover:border-[#B8C4D0]'
                          }`}
                        >
                          {tk}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onApplyAdaptiveThickness}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md bg-[#FAF1DF] border border-[#E0C085] text-[#8B5A0E] hover:bg-[#F4E6C9] transition-colors cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>{t.adaptiveThickness}</span>
                  </button>
                </section>

                <hr className="border-[#E8EDF2]" />

                {/* Last Slice Policy & Sanding Stock */}
                <section className="space-y-2.5">
                  <div className="text-xs font-bold text-[#141B24]">{t.lastSliceLabel}</div>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#F3F5F7] rounded-md">
                    {(['keep', 'merge'] as LastSlicePolicy[]).map((pol) => (
                      <button
                        key={pol}
                        type="button"
                        onClick={() => onLastSlicePolicyChange(pol)}
                        className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                          lastSlicePolicy === pol
                            ? 'bg-white text-[#136355] shadow-xs'
                            : 'text-[#4B5868] hover:text-[#141B24]'
                        }`}
                      >
                        {pol === 'keep' ? t.lastSliceKeep : t.lastSliceMerge}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="last-slice-min" className="block text-[10px] text-[#667587] mb-0.5">
                        {t.lastSliceMinLabel} (mm)
                      </label>
                      <input
                        id="last-slice-min"
                        type="number"
                        min={2}
                        max={100}
                        step={1}
                        value={lastSliceMinMm}
                        onChange={(e) =>
                          onLastSliceMinMmChange(Math.max(2, Number(e.target.value) || 10))
                        }
                        className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded bg-white dir-ltr"
                      />
                    </div>
                    <div>
                      <label htmlFor="allowance-mm" className="block text-[10px] text-[#667587] mb-0.5">
                        {t.allowanceLabel} (mm)
                      </label>
                      <input
                        id="allowance-mm"
                        type="number"
                        min={0}
                        max={25}
                        step={0.5}
                        value={allowanceMm}
                        onChange={(e) =>
                          onAllowanceMmChange(Math.max(0, Number(e.target.value) || 0))
                        }
                        className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded bg-white dir-ltr"
                      />
                    </div>
                  </div>
                </section>

                <hr className="border-[#E8EDF2]" />

                {/* Smart Hollowing & Structural Ribs */}
                <section className="space-y-2">
                  <label className="flex items-center justify-between text-xs font-bold text-[#141B24] cursor-pointer">
                    <span className="inline-flex items-center gap-1.5">
                      <Box className="w-3.5 h-3.5 text-[#136355]" />
                      <span>{t.hollowSection}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={hollowing.enabled}
                      onChange={(e) =>
                        onHollowingChange({ ...hollowing, enabled: e.target.checked })
                      }
                      className="accent-[#136355] w-4 h-4"
                    />
                  </label>
                  {hollowing.enabled && (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="wall-thick" className="block text-[10px] text-[#667587] mb-0.5">
                            {t.wallThickness} (mm)
                          </label>
                          <input
                            id="wall-thick"
                            type="number"
                            min={10}
                            max={100}
                            value={hollowing.wallThicknessMm}
                            onChange={(e) =>
                              onHollowingChange({
                                ...hollowing,
                                wallThicknessMm: Math.max(10, Number(e.target.value) || 25),
                              })
                            }
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded bg-white dir-ltr"
                          />
                        </div>
                        <div>
                          <label htmlFor="rib-spacing" className="block text-[10px] text-[#667587] mb-0.5">
                            {t.ribSpacing} (mm)
                          </label>
                          <input
                            id="rib-spacing"
                            type="number"
                            min={40}
                            max={400}
                            step={10}
                            value={hollowing.ribSpacingMm}
                            onChange={(e) =>
                              onHollowingChange({
                                ...hollowing,
                                ribSpacingMm: Math.max(40, Number(e.target.value) || 160),
                              })
                            }
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded bg-white dir-ltr"
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs font-semibold text-[#0E4D42] bg-[#E5F2EF] rounded-md px-3 py-1.5">
                        <span>{t.savingsLabel}</span>
                        <span className="font-mono tabular-nums dir-ltr">
                          {avgHollowSavingsPct.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ==================== TOOL 4: THERMAL ANALYSIS, AXIS DIRECTION & SMART FLIP ==================== */}
            {activeTool === 'thermal' && (
              <div className="space-y-4">
                {/* 3-Axis Undercut Thermal Heatmap + Optimal Orientation */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold text-[#141B24] inline-flex items-center gap-1.5">
                    <Flame className="w-3.5 h-3.5 text-[#DC2626]" />
                    <span>{t.heatmapToggle}</span>
                  </h3>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={onToggleHeatmap}
                      aria-pressed={showHeatmap}
                      className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                        showHeatmap
                          ? 'border-[#DC2626] bg-[#FCEAEA] text-[#991B1B]'
                          : 'border-[#D9E0E7] bg-white text-[#141B24] hover:bg-[#F8FAFB]'
                      }`}
                    >
                      <Flame className="w-3.5 h-3.5 shrink-0" />
                      <span>{t.heatmapToggle}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onFindBestOrientation}
                      className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md border border-[#136355]/40 bg-[#E5F2EF] text-[#0E4D42] hover:bg-[#D1E8E2] cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5 shrink-0" />
                      <span>{t.findBestOrientation}</span>
                    </button>
                  </div>

                  {/* Crisp thermal legend */}
                  <div className="flex items-center justify-between text-[10px] text-[#4B5868] bg-[#F8FAFB] border border-[#E4EAF0] rounded-md px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#0E5E54]" />
                      <span>{t.singleSidedOk}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#EA580C]" />
                      <span>{t.undercutWarn}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626]" />
                      <span>{t.doubleSidedReq}</span>
                    </span>
                  </div>

                  {orientationNote && (
                    <div className="text-[11px] font-semibold text-[#0E4D42] bg-[#E5F2EF] rounded-md px-2.5 py-1.5">
                      {orientationNote}
                    </div>
                  )}
                </section>

                <hr className="border-[#E8EDF2]" />

                {/* Smart 180° Machine Flip */}
                <section className="rounded-lg border border-[#D9E0E7] bg-[#F8FAFB] p-3 space-y-2">
                  <label className="flex items-start justify-between gap-2 text-xs font-bold text-[#141B24] cursor-pointer">
                    <span className="inline-flex items-start gap-1.5 leading-snug">
                      <RefreshCw className="w-3.5 h-3.5 text-[#136355] shrink-0 mt-0.5" />
                      <span>{t.smartFlipToggle}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={autoFlipForCurves}
                      onChange={(e) => onAutoFlipForCurvesChange(e.target.checked)}
                      className="accent-[#136355] w-4 h-4 shrink-0 mt-0.5"
                    />
                  </label>
                  <p className="text-[11px] leading-snug text-[#667587]">{t.smartFlipHint}</p>
                  <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[#E4EAF0]">
                    <span
                      className={`font-semibold ${
                        activeFlippedCount > 0
                          ? 'text-[#0E4D42]'
                          : recommendedFlipCount > 0
                            ? 'text-[#A67016]'
                            : 'text-[#667587]'
                      }`}
                    >
                      {activeFlippedCount > 0
                        ? `${activeFlippedCount} ${t.smartFlipSummary}`
                        : recommendedFlipCount > 0
                          ? `${recommendedFlipCount} ${t.recommendFlipTag} (180°)`
                          : t.smartFlipNoneNeeded}
                    </span>
                  </div>
                </section>

                <hr className="border-[#E8EDF2]" />

                {/* Manual 0-360° Cut-Plane & Axes Rotation around Stationary Model */}
                {renderAxisRotation360Control('thermal')}

                <hr className="border-[#E8EDF2]" />

                {/* Slicing Axis Orientation (90° X / Y / Z + Custom Tilt + Comparison) */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#141B24] inline-flex items-center gap-1.5">
                      <RotateCw className="w-3.5 h-3.5 text-[#136355]" />
                      <span>{t.rotateSection}</span>
                    </span>
                    <div
                      className="flex items-center gap-1"
                      role="group"
                      aria-label={t.rotateSection}
                    >
                      {(['X', 'Y', 'Z'] as SliceAxis[]).map((ax) => {
                        const isActive = sliceVector.mode === 'axis' && axis === ax;
                        return (
                          <button
                            key={ax}
                            type="button"
                            onClick={() => onRotateSlicingAxis(ax)}
                            aria-pressed={isActive}
                            className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded border transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-[#136355] border-[#136355] text-white'
                                : 'border-[#D9E0E7] bg-white hover:bg-[#EAEFF3] text-[#141B24]'
                            }`}
                          >
                            {ax}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <p className="text-[11px] leading-snug text-[#667587]">{t.rotateSlicingHint}</p>

                  {/* Standard vs Custom Vector Tilt */}
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#F3F5F7] rounded-md">
                    <button
                      type="button"
                      onClick={() =>
                        onSliceVectorChange({
                          ...sliceVector,
                          mode: 'axis',
                          tiltADeg: 0,
                          tiltBDeg: 0,
                        })
                      }
                      className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                        sliceVector.mode === 'axis'
                          ? 'bg-white text-[#136355] shadow-xs'
                          : 'text-[#4B5868] hover:text-[#141B24]'
                      }`}
                    >
                      {t.standardAxisLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSliceVectorChange({ ...sliceVector, mode: 'custom' })}
                      className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                        sliceVector.mode === 'custom'
                          ? 'bg-white text-[#136355] shadow-xs'
                          : 'text-[#4B5868] hover:text-[#141B24]'
                      }`}
                    >
                      {t.customVectorLabel}
                    </button>
                  </div>

                  {sliceVector.mode === 'custom' && (
                    <div className="grid grid-cols-2 gap-2.5 rounded-md border border-[#D9E0E7] bg-[#F8FAFB] p-2.5">
                      <div>
                        <div className="flex justify-between text-[10px] text-[#667587] mb-1">
                          <span>{t.vectorTiltA}</span>
                          <span className="font-mono tabular-nums dir-ltr">
                            {sliceVector.tiltADeg}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-45}
                          max={45}
                          step={1}
                          value={sliceVector.tiltADeg}
                          onChange={(e) =>
                            onSliceVectorChange({
                              ...sliceVector,
                              tiltADeg: Number(e.target.value),
                            })
                          }
                          className="cad-slider w-full"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-[10px] text-[#667587] mb-1">
                          <span>{t.vectorTiltB}</span>
                          <span className="font-mono tabular-nums dir-ltr">
                            {sliceVector.tiltBDeg}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-45}
                          max={45}
                          step={1}
                          value={sliceVector.tiltBDeg}
                          onChange={(e) =>
                            onSliceVectorChange({
                              ...sliceVector,
                              tiltBDeg: Number(e.target.value),
                            })
                          }
                          className="cad-slider w-full"
                        />
                      </div>
                    </div>
                  )}

                  {/* Axis comparison */}
                  <div className="space-y-1.5">
                    {axisComparison.map((info) => {
                      const isSelected = info.axis === axis;
                      const axisLabel =
                        info.axis === 'Y' ? t.axisY : info.axis === 'X' ? t.axisX : t.axisZ;
                      return (
                        <button
                          key={info.axis}
                          type="button"
                          onClick={() => onAxisChange(info.axis)}
                          className={`w-full text-start p-2.5 rounded-md border transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-[#136355] bg-[#E5F2EF]'
                              : 'border-[#D9E0E7] bg-white hover:border-[#B8C4D0]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs font-bold ${isSelected ? 'text-[#0E4D42]' : 'text-[#141B24]'}`}
                            >
                              {axisLabel}
                            </span>
                            <span className="text-[10px] font-semibold text-[#667587]">
                              {info.isRecommended ? `${t.recommended} · ` : ''}
                              {info.sliceCount} {lang === 'ar' ? 'شريحة' : 'slices'}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[11px] text-[#4B5868]">
                            <span className="inline-flex items-baseline gap-1">
                              <span className="font-mono tabular-nums dir-ltr">
                                {formatDim(info.maxSliceWidth, unit)}×
                                {formatDim(info.maxSliceLength, unit)}
                              </span>
                              <span>{unitLabel}</span>
                            </span>
                            <span className="font-mono tabular-nums">
                              ~{info.estimatedSheets} {lang === 'ar' ? 'ألواح' : 'sheets'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}
          </div>

          {/* Unboxed Clean Live Metrics Strip inside Drawer Footer */}
          <div className="px-4 py-2.5 border-t border-[#E4EAF0] bg-[#F8FAFB] shrink-0">
            <div className="flex items-center justify-between text-[11px] text-[#4B5868]">
              <span>
                {t.minSliceWidth}:{' '}
                <strong className="font-mono tabular-nums text-[#136355] dir-ltr inline-block">
                  {formatDim(nesting.overallMinWidth, unit)}×
                  {formatDim(nesting.overallMinLength, unit)}
                </strong>{' '}
                {unitLabel}
              </span>
              <span className="font-mono tabular-nums text-[#141B24]">
                {sliceCount} {lang === 'ar' ? 'شريحة' : 'slices'} · {nesting.totalSheets}{' '}
                {lang === 'ar' ? 'لوح' : 'sh'}
              </span>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
