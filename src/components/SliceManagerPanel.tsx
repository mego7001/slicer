import { Scissors, Merge, Wand2, Eye, EyeOff, Minus, Plus, AlertTriangle, CheckCircle2, Download, RefreshCw } from 'lucide-react';
import type {
  ComputedSlice,
  Language,
  MaterialPreset,
  PackedMesh,
  SliceAxis,
  SliceGeometryMode,
  Unit,
  Vec3,
} from '../types/slicer';
import type { UndercutReportItem } from '../utils/undercutCheck';
import { buildSliceStlFilename, exportSliceToBinarySTL } from '../utils/stlExporter';
import { export3DSlabToBinarySTL } from '../utils/slabClipper3D';
import { triggerFileDownload } from '../utils/exporters';
import { formatDim, I18N } from '../utils/i18n';

interface SliceManagerPanelProps {
  slices: ComputedSlice[];
  selectedSliceId: string | null;
  onSelectSlice: (id: string) => void;
  onUpdateThickness: (index: number, newThickness: number) => void;
  onToggleEnabled: (index: number) => void;
  onSplitSlice: (index: number) => void;
  onMergeSlice: (index: number) => void;
  onApplyUniform: () => void;
  onApplyAdaptive: () => void;
  onEnableAll: () => void;
  autoFlipForCurves: boolean;
  onAutoFlipForCurvesChange: (checked: boolean) => void;
  onToggleSliceFlip: (index: number) => void;
  recommendedFlipCount: number;
  materialPreset: MaterialPreset;
  unit: Unit;
  lang: Language;
  globalThickness: number;
  sheetWidth: number;
  sheetLength: number;
  modelName: string;
  axis: SliceAxis;
  undercuts: Record<string, UndercutReportItem>;
  groundToZ0: boolean;
  includeDowels: boolean;
  dowelDepthMm: number;
  sliceGeometryMode: SliceGeometryMode;
  packedMesh?: PackedMesh;
  targetSize?: Vec3;
}

function SliceMiniContour({ slice }: { slice: ComputedSlice }) {
  if (slice.contours.length === 0 || slice.bbox.width < 1 || slice.bbox.height < 1) {
    return (
      <div className="w-16 h-12 rounded border border-[#E4EAF0] bg-[#F8FAFB] flex items-center justify-center text-[10px] text-[#667587]">
        —
      </div>
    );
  }
  const pad = Math.max(slice.bbox.width, slice.bbox.height) * 0.08;
  const vb = `${slice.bbox.minX - pad} ${slice.bbox.minY - pad} ${slice.bbox.width + pad * 2} ${slice.bbox.height + pad * 2}`;

  return (
    <svg
      viewBox={vb}
      className="w-16 h-12 rounded border border-[#D9E0E7] bg-[#F8FAFB] p-0.5 shrink-0"
      aria-hidden="true"
    >
      {slice.contours.map((c, idx) => {
        const d =
          c.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + ' Z';
        return (
          <path
            key={idx}
            d={d}
            fill={c.isHole ? '#F8FAFB' : '#D5EAE5'}
            stroke={c.isHole ? '#2563EB' : '#136355'}
            strokeWidth={Math.max(slice.bbox.width, slice.bbox.height) * 0.03}
          />
        );
      })}
      {slice.cavityContours?.map((c, idx) => {
        const d =
          c.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + ' Z';
        return (
          <path
            key={`cav-${idx}`}
            d={d}
            fill="#FFFFFF"
            stroke="#0891B2"
            strokeWidth={Math.max(slice.bbox.width, slice.bbox.height) * 0.02}
          />
        );
      })}
      {slice.dowels.map((d, idx) => (
        <circle
          key={`d-${idx}`}
          cx={d.x}
          cy={d.y}
          r={Math.max(d.diameter * 0.7, Math.max(slice.bbox.width, slice.bbox.height) * 0.035)}
          fill="#B91C1C"
        />
      ))}
    </svg>
  );
}

export function SliceManagerPanel({
  slices,
  selectedSliceId,
  onSelectSlice,
  onUpdateThickness,
  onToggleEnabled,
  onSplitSlice,
  onMergeSlice,
  onApplyUniform,
  onApplyAdaptive,
  onEnableAll,
  autoFlipForCurves,
  onAutoFlipForCurvesChange,
  onToggleSliceFlip,
  recommendedFlipCount,
  materialPreset,
  unit,
  lang,
  globalThickness,
  sheetWidth,
  sheetLength,
  modelName,
  axis,
  undercuts,
  groundToZ0,
  includeDowels,
  dowelDepthMm,
  sliceGeometryMode,
  packedMesh,
  targetSize,
}: SliceManagerPanelProps) {
  const t = I18N[lang];
  const unitLabel = unit === 'cm' ? t.unitCm : unit === 'in' ? t.unitIn : t.unitMm;
  const totalThicknessMm = slices.reduce((sum, s) => sum + (s.enabled ? s.thickness : 0), 0);
  const disabledCount = slices.filter((s) => !s.enabled).length;

  return (
    <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6 bg-[#F3F5F7]">
      <div className="max-w-[1280px] mx-auto space-y-5">
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold text-[#141B24]">{t.slicesTitle}</h1>
              <span
                className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                  sliceGeometryMode === '3d_relief'
                    ? 'bg-[#E5F2EF] border-[#136355]/30 text-[#0E4D42]'
                    : 'bg-[#FAF1DF] border-[#E0C085] text-[#8B5A0E]'
                }`}
              >
                {sliceGeometryMode === '3d_relief' ? t.sliceMode3D : t.sliceMode2D}
              </span>
            </div>
            <p className="text-sm text-[#4B5868] mt-1">{t.slicesSubtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {disabledCount > 0 && (
              <button
                type="button"
                onClick={onEnableAll}
                className="px-3 py-2 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white text-[#141B24] hover:bg-[#F3F5F7] cursor-pointer whitespace-nowrap"
              >
                {t.enableAll} ({disabledCount})
              </button>
            )}
            <button
              type="button"
              onClick={onApplyUniform}
              className="px-3 py-2 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white text-[#141B24] hover:bg-[#F3F5F7] cursor-pointer whitespace-nowrap"
            >
              {t.applyToAll} ({globalThickness} mm)
            </button>
            <button
              type="button"
              onClick={onApplyAdaptive}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-[#136355] text-white hover:bg-[#0E4D42] cursor-pointer whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{t.adaptiveThickness}</span>
            </button>
          </div>
        </div>

        {/* Smart 180° Machine Flip Bar */}
        <div className="bg-white border border-[#D9E0E7] rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="flex items-start sm:items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoFlipForCurves}
              onChange={(e) => onAutoFlipForCurvesChange(e.target.checked)}
              className="accent-[#136355] w-4 h-4 shrink-0 mt-0.5 sm:mt-0"
            />
            <div>
              <div className="text-xs font-bold text-[#141B24] inline-flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 text-[#136355]" />
                <span>{t.smartFlipToggle}</span>
              </div>
              <p className="text-[11px] text-[#667587] mt-0.5">{t.smartFlipHint}</p>
            </div>
          </label>
          <span
            className={`px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap self-start sm:self-center ${
              slices.some((s) => s.flippedOnMachine)
                ? 'bg-[#E5F2EF] text-[#0E4D42]'
                : recommendedFlipCount > 0
                  ? 'bg-[#FAF1DF] text-[#8B5A0E]'
                  : 'bg-[#F3F5F7] text-[#4B5868]'
            }`}
          >
            {slices.some((s) => s.flippedOnMachine)
              ? `${slices.filter((s) => s.flippedOnMachine).length} ${t.smartFlipSummary}`
              : recommendedFlipCount > 0
                ? `${recommendedFlipCount} ${t.recommendFlipTag} (180°)`
                : t.smartFlipNoneNeeded}
          </span>
        </div>

        {/* Visual proportional stack bar */}
        <div className="bg-white border border-[#D9E0E7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#4B5868] mb-2">
            <span>
              {t.sliceCount}: <strong className="font-mono text-[#141B24]">{slices.length}</strong>
              {' · '}
              {lang === 'ar' ? 'الارتفاع/الطول الإجمالي' : 'Total Stack'}:{' '}
              <strong className="font-mono tabular-nums text-[#141B24]">
                {formatDim(totalThicknessMm, unit)} {unitLabel}
              </strong>
            </span>
            <span className="font-mono tabular-nums text-[#667587] dir-ltr">
              {formatDim(sheetWidth, unit)} × {formatDim(sheetLength, unit)} {unitLabel}
            </span>
          </div>

          <div className="flex w-full h-10 rounded-md overflow-hidden border border-[#D9E0E7] bg-[#EAEFF3]">
            {slices.map((s) => {
              const isSelected = s.id === selectedSliceId;
              const isOver = !s.fitsSheet && !s.fitsSheetRotated;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSlice(s.id)}
                  title={`#${s.number} · ${s.thickness}mm`}
                  style={{ flexGrow: Math.max(1, s.thickness) }}
                  className={`h-full border-e border-white/60 transition-opacity text-[10px] font-mono tabular-nums font-semibold flex items-center justify-center cursor-pointer ${
                    !s.enabled
                      ? 'bg-[#CBD5E1] text-[#475569] opacity-50'
                      : isSelected
                        ? 'bg-[#A67016] text-white'
                        : isOver
                          ? 'bg-[#DC2626] text-white'
                          : s.index % 2 === 0
                            ? 'bg-[#136355] text-white hover:bg-[#0E4D42]'
                            : 'bg-[#267A6B] text-white hover:bg-[#136355]'
                  }`}
                >
                  {s.thickness}
                </button>
              );
            })}
          </div>
        </div>

        {/* Per-Slice Editable Table */}
        <div className="bg-white border border-[#D9E0E7] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-[#F8FAFB] border-b border-[#D9E0E7] text-xs font-semibold text-[#4B5868]">
                  <th className="py-3 px-4 text-start">{t.sliceColNum}</th>
                  <th className="py-3 px-4 text-start">{t.sliceColThickness}</th>
                  <th className="py-3 px-4 text-start">{t.sliceColMinDims}</th>
                  <th className="py-3 px-4 text-start">{t.sliceColArea}</th>
                  <th className="py-3 px-4 text-start">{t.sliceColStatus}</th>
                  <th className="py-3 px-4 text-start">
                    {lang === 'ar' ? (
                      <span className="inline-flex items-baseline gap-1">
                        <span>فحص</span>
                        <span className="dir-ltr inline-block font-mono">3-Axis</span>
                      </span>
                    ) : (
                      t.undercutCol
                    )}
                  </th>
                  <th className="py-3 px-4 text-start">{t.machinePoseCol}</th>
                  <th className="py-3 px-4 text-end">{t.sliceColActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAEFF3]">
                {slices.map((s, idx) => {
                  const isSelected = s.id === selectedSliceId;
                  const holeCount = s.contours.filter((c) => c.isHole).length;
                  const statusLabel = s.fitsSheet
                    ? t.fitsSheet
                    : s.fitsSheetRotated
                      ? t.fitsRotated
                      : t.oversized;
                  const isOver = !s.fitsSheet && !s.fitsSheetRotated;

                  return (
                    <tr
                      key={s.id}
                      onClick={() => onSelectSlice(s.id)}
                      className={`transition-colors ${
                        !s.enabled
                          ? 'opacity-50 bg-[#F8FAFB]'
                          : isSelected
                            ? 'bg-[#FAF1DF]/55'
                            : 'hover:bg-[#F8FAFB]'
                      }`}
                    >
                      {/* Slice # + contour preview */}
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-3">
                          <SliceMiniContour slice={s} />
                          <div>
                            <div className="font-mono font-bold text-[#141B24] tabular-nums">
                              #{String(s.number).padStart(2, '0')}
                            </div>
                            <div className="text-[11px] text-[#667587] font-mono tabular-nums dir-ltr">
                              {Math.round(s.offsetStart)}–{Math.round(s.offsetEnd)} mm
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Per-slice thickness control */}
                      <td className="py-2.5 px-4" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Decrease slice ${s.number} thickness`}
                            onClick={() => onUpdateThickness(idx, Math.max(2, s.thickness - 5))}
                            className="w-7 h-7 rounded border border-[#D9E0E7] bg-white hover:bg-[#F3F5F7] flex items-center justify-center text-[#4B5868] cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={2}
                            max={250}
                            step={1}
                            aria-label={`Slice ${s.number} thickness in mm`}
                            value={s.thickness}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              if (Number.isFinite(val) && val >= 2) {
                                onUpdateThickness(idx, val);
                              }
                            }}
                            className="w-16 px-2 py-1 text-xs font-mono font-semibold text-center tabular-nums border border-[#D9E0E7] rounded bg-white text-[#141B24] focus:outline-none focus:border-[#136355] dir-ltr"
                          />
                          <button
                            type="button"
                            aria-label={`Increase slice ${s.number} thickness`}
                            onClick={() => onUpdateThickness(idx, Math.min(250, s.thickness + 5))}
                            className="w-7 h-7 rounded border border-[#D9E0E7] bg-white hover:bg-[#F3F5F7] flex items-center justify-center text-[#4B5868] cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <span className="text-[11px] text-[#667587] font-mono">mm</span>
                        </div>
                        <div className="mt-1 flex gap-1">
                          {materialPreset.availableThicknesses.slice(0, 4).map((tk) => (
                            <button
                              key={tk}
                              type="button"
                              onClick={() => onUpdateThickness(idx, tk)}
                              className={`px-1.5 py-0.5 text-[10px] font-mono rounded cursor-pointer ${
                                s.thickness === tk
                                  ? 'bg-[#136355] text-white'
                                  : 'bg-[#EAEFF3] text-[#4B5868] hover:bg-[#D9E0E7]'
                              }`}
                            >
                              {tk}
                            </button>
                          ))}
                        </div>
                      </td>

                      {/* Minimum W × L + optimal rotation */}
                      <td className="py-2.5 px-4">
                        <div className="text-xs font-semibold text-[#141B24] inline-flex items-baseline gap-1">
                          <span className="font-mono tabular-nums dir-ltr">
                            {formatDim(s.minRect.width, unit)} × {formatDim(s.minRect.length, unit)}
                          </span>
                          <span>{unitLabel}</span>
                        </div>
                        <div className="text-[11px] text-[#667587] flex items-baseline gap-1">
                          <span>{t.optimalAngle}:</span>
                          <span className="font-mono tabular-nums dir-ltr">
                            {s.minRect.angleDeg.toFixed(1)}°
                          </span>
                        </div>
                      </td>

                      {/* Area, perimeter, holes, dowels, mortise & hollow savings */}
                      <td className="py-2.5 px-4">
                        <div className="font-mono text-xs tabular-nums text-[#141B24] dir-ltr inline-block">
                          {(s.netArea / 10000).toFixed(2)} dm² · {(s.perimeter / 1000).toFixed(2)} m
                        </div>
                        <div className="text-[11px] text-[#667587] flex flex-wrap gap-x-2">
                          <span>
                            {t.holeCountLabel}: {holeCount} · {t.dowelCountLabel}: {s.dowels.length}
                          </span>
                          {(s.mortiseJoints?.length ?? 0) > 0 && (
                            <span className="text-[#7E22CE] font-semibold">
                              +{s.mortiseJoints?.length} M&T
                            </span>
                          )}
                          {(s.hollowSavingsPct ?? 0) > 0 && (
                            <span className="text-[#0891B2] font-semibold">
                              {t.savingsLabel} {(s.hollowSavingsPct ?? 0).toFixed(0)}%
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Fit status (text + icon, never hue alone) */}
                      <td className="py-2.5 px-4">
                        <div
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            isOver
                              ? 'text-[#B91C1C]'
                              : s.fitsSheet
                                ? 'text-[#136355]'
                                : 'text-[#A67016]'
                          }`}
                        >
                          {isOver ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>{statusLabel}</span>
                        </div>
                      </td>

                      {/* 3-Axis Undercut + Tool Radius Check */}
                      <td className="py-2.5 px-4">
                        <div className="space-y-0.5">
                          {(() => {
                            const uc = undercuts[s.id];
                            if (!uc || !uc.hasUndercut) {
                              return (
                                <span className="text-xs font-semibold text-[#136355]">
                                  {t.singleSidedOk}
                                </span>
                              );
                            }
                            return (
                              <span
                                className={`inline-flex items-center gap-1 text-xs font-semibold ${
                                  uc.needsDoubleSided ? 'text-[#B91C1C]' : 'text-[#A67016]'
                                }`}
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>{uc.needsDoubleSided ? t.doubleSidedReq : t.undercutWarn}</span>
                              </span>
                            );
                          })()}
                          {(s.toolRadiusWarnings?.length ?? 0) > 0 && (
                            <div className="text-[10px] font-medium text-[#A67016] flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              <span>
                                {s.toolRadiusWarnings?.length} {t.toolRadiusWarnLabel}
                              </span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* CNC Machine Bed Pose (Normal Upright vs Flipped 180°) */}
                      <td className="py-2.5 px-4" onClick={(e) => e.stopPropagation()}>
                        {(() => {
                          const uc = undercuts[s.id];
                          const isFlipped = Boolean(s.flippedOnMachine);
                          return (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => onToggleSliceFlip(idx)}
                                aria-pressed={isFlipped}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                  isFlipped
                                    ? 'border-[#136355] bg-[#E5F2EF] text-[#0E4D42]'
                                    : 'border-[#D9E0E7] bg-white text-[#4B5868] hover:border-[#B8C4D0] hover:text-[#141B24]'
                                }`}
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>{isFlipped ? t.machinePoseFlipped : t.machinePoseNormal}</span>
                              </button>
                              {uc?.recommendFlip && (
                                <div className="text-[10px] font-semibold text-[#A67016]">
                                  {t.recommendFlipTag} (+{uc.flipCurveGainPct}%)
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Actions */}
                      <td className="py-2.5 px-4 text-end" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const use3D =
                                sliceGeometryMode === '3d_relief' &&
                                Boolean(packedMesh && packedMesh.triangleCount > 0 && targetSize);
                              const flipForMachine = Boolean(s.flippedOnMachine);
                              const stlBuf = use3D
                                ? export3DSlabToBinarySTL(packedMesh!, targetSize!, axis, slices, idx, {
                                    modelName,
                                    groundToZ0,
                                    flipForMachine,
                                  })
                                : exportSliceToBinarySTL(s, {
                                    modelName,
                                    axis,
                                    groundToZ0,
                                    includeDowels,
                                    dowelDepthMm,
                                  });
                              const baseName = buildSliceStlFilename(modelName, axis, s);
                              const fileName = use3D
                                ? baseName.replace(/\.stl$/i, flipForMachine ? '_FLIP180_3D.stl' : '_3D.stl')
                                : baseName;
                              triggerFileDownload(
                                new Blob([stlBuf], { type: 'application/octet-stream' }),
                                fileName,
                                'application/octet-stream'
                              );
                            }}
                            disabled={s.contours.length === 0}
                            title={
                              sliceGeometryMode === '3d_relief'
                                ? buildSliceStlFilename(modelName, axis, s).replace(
                                    /\.stl$/i,
                                    s.flippedOnMachine ? '_FLIP180_3D.stl' : '_3D.stl'
                                  )
                                : buildSliceStlFilename(modelName, axis, s)
                            }
                            aria-label={`${t.downloadSliceStl} #${s.number}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#136355]/40 bg-[#E5F2EF] hover:bg-[#D1E8E2] text-[#0E4D42] text-[10px] font-mono font-bold disabled:opacity-40 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>{sliceGeometryMode === '3d_relief' ? 'STL 3D' : t.downloadSliceStl}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSplitSlice(idx)}
                            disabled={s.thickness < 4}
                            title={t.splitSlice}
                            aria-label={`${t.splitSlice} #${s.number}`}
                            className="p-1.5 rounded border border-[#D9E0E7] bg-white hover:bg-[#F3F5F7] text-[#4B5868] disabled:opacity-40 cursor-pointer"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onMergeSlice(idx)}
                            disabled={idx >= slices.length - 1}
                            title={t.mergeSlice}
                            aria-label={`${t.mergeSlice} #${s.number}`}
                            className="p-1.5 rounded border border-[#D9E0E7] bg-white hover:bg-[#F3F5F7] text-[#4B5868] disabled:opacity-40 cursor-pointer"
                          >
                            <Merge className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleEnabled(idx)}
                            aria-label={`${s.enabled ? 'Hide' : 'Show'} #${s.number}`}
                            className="p-1.5 rounded border border-[#D9E0E7] bg-white hover:bg-[#F3F5F7] text-[#4B5868] cursor-pointer"
                          >
                            {s.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
