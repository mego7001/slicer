import { useState } from 'react';
import { AlertTriangle, RotateCw, Grid2x2 } from 'lucide-react';
import {
  BED_PRESETS,
  type Language,
  type NestingResult,
  type NestingSettings,
  type Unit,
} from '../types/slicer';
import { formatDim, I18N, unitToMmFactor } from '../utils/i18n';

interface NestingSheetViewProps {
  nesting: NestingResult;
  settings: NestingSettings;
  onChangeSettings: (next: NestingSettings) => void;
  selectedSliceId: string | null;
  onSelectSlice: (id: string) => void;
  unit: Unit;
  lang: Language;
  showDowels: boolean;
}

export function NestingSheetView({
  nesting,
  settings,
  onChangeSettings,
  selectedSliceId,
  onSelectSlice,
  unit,
  lang,
  showDowels,
}: NestingSheetViewProps) {
  const t = I18N[lang];
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const unitLabel = unit === 'cm' ? t.unitCm : unit === 'in' ? t.unitIn : t.unitMm;
  const unitFactor = unitToMmFactor(unit);
  const step = unit === 'cm' ? 1 : unit === 'in' ? 0.5 : 10;

  const safeIdx = Math.min(activeSheetIdx, Math.max(0, nesting.sheets.length - 1));
  const currentSheet = nesting.sheets[safeIdx];

  return (
    <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6 bg-[#F3F5F7]">
      <div className="max-w-[1280px] mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#141B24]">{t.nestingTitle}</h1>
            <p className="text-sm text-[#4B5868] mt-1">{t.nestingSubtitle}</p>
          </div>
          <div className="text-xs font-medium text-[#4B5868]">
            {t.minSheetNeeded}:{' '}
            <span className="font-mono font-bold tabular-nums text-[#136355] dir-ltr inline-block">
              {formatDim(nesting.maxUsedSheetWidth || nesting.overallMinWidth + 20, unit)} ×{' '}
              {formatDim(nesting.maxUsedSheetLength || nesting.overallMinLength + 20, unit)}
            </span>{' '}
            {unitLabel}
          </div>
        </div>

        {/* Summary KPI Strip (Single-elevation unboxed hairline strip) */}
        <div className="bg-white border border-[#D9E0E7] rounded-lg grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-[#E4EAF0]">
          <div className="p-3.5">
            <div className="text-xs text-[#667587]">{t.estSheets}</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#141B24]">
              {nesting.totalSheets}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-xs text-[#667587]">{t.minUsedSize}</div>
            <div className="mt-1 text-base font-bold text-[#136355] inline-flex items-baseline gap-1">
              {currentSheet ? (
                <>
                  <span className="font-mono tabular-nums dir-ltr">
                    {formatDim(currentSheet.usedWidth, unit)} × {formatDim(currentSheet.usedLength, unit)}
                  </span>
                  <span className="text-xs font-semibold">{unitLabel}</span>
                </>
              ) : (
                '—'
              )}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-xs text-[#667587]">{t.utilization}</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#136355] dir-ltr inline-block">
              {nesting.utilizationPct.toFixed(1)}%
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-xs text-[#667587]">{t.waste}</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#A67016] dir-ltr inline-block">
              {nesting.wastePct.toFixed(1)}%
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-xs text-[#667587]">{t.totalCutLength}</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#141B24] dir-ltr inline-block">
              {nesting.totalCutLengthM.toFixed(1)} m
            </div>
          </div>
        </div>

        {/* Working Sheet Dimensions + Nesting Controls Bar */}
        <div className="bg-white border border-[#D9E0E7] rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3 pb-3 border-b border-[#E4EAF0]">
            <div className="min-w-[200px] flex-1 sm:flex-none">
              <label htmlFor="bed-preset-select" className="block text-[11px] font-semibold text-[#4B5868] mb-1">
                {t.sheetSection}
              </label>
              <select
                id="bed-preset-select"
                value={
                  BED_PRESETS.find((b) => b.width === settings.sheetWidth && b.length === settings.sheetLength)?.id ??
                  'custom'
                }
                onChange={(e) => {
                  const found = BED_PRESETS.find((b) => b.id === e.target.value);
                  if (found) onChangeSettings({ ...settings, sheetWidth: found.width, sheetLength: found.length });
                }}
                className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-[#D9E0E7] rounded-md text-[#141B24] focus:outline-none focus:border-[#136355]"
              >
                {BED_PRESETS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {lang === 'ar' ? b.nameAr : b.nameEn}
                  </option>
                ))}
                <option value="custom">{lang === 'ar' ? 'مقاس مخصص' : 'Custom Size'}</option>
              </select>
            </div>

            <div>
              <label htmlFor="sheet-w" className="block text-[11px] font-medium text-[#4B5868] mb-1">
                {t.sheetWidth} ({unitLabel})
              </label>
              <input
                id="sheet-w"
                type="number"
                min={10}
                step={step}
                value={Number((settings.sheetWidth / unitFactor).toFixed(unit === 'cm' ? 1 : 0))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 5) {
                    onChangeSettings({ ...settings, sheetWidth: Math.round(v * unitFactor) });
                  }
                }}
                className="w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md focus:outline-none focus:border-[#136355] dir-ltr"
              />
            </div>

            <div>
              <label htmlFor="sheet-l" className="block text-[11px] font-medium text-[#4B5868] mb-1">
                {t.sheetLength} ({unitLabel})
              </label>
              <input
                id="sheet-l"
                type="number"
                min={10}
                step={step}
                value={Number((settings.sheetLength / unitFactor).toFixed(unit === 'cm' ? 1 : 0))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 5) {
                    onChangeSettings({ ...settings, sheetLength: Math.round(v * unitFactor) });
                  }
                }}
                className="w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md focus:outline-none focus:border-[#136355] dir-ltr"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="nest-margin" className="text-xs font-medium text-[#4B5868] whitespace-nowrap">
                {t.marginLabel} (mm)
              </label>
              <input
                id="nest-margin"
                type="number"
                min={0}
                max={100}
                value={settings.marginMm}
                onChange={(e) => onChangeSettings({ ...settings, marginMm: Math.max(0, Number(e.target.value) || 0) })}
                className="w-16 px-2 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
              />
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="nest-spacing" className="text-xs font-medium text-[#4B5868] whitespace-nowrap">
                {t.spacingLabel} (mm)
              </label>
              <input
                id="nest-spacing"
                type="number"
                min={1}
                max={100}
                value={settings.spacingMm}
                onChange={(e) => onChangeSettings({ ...settings, spacingMm: Math.max(1, Number(e.target.value) || 1) })}
                className="w-16 px-2 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#141B24] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoRotate}
                onChange={(e) => onChangeSettings({ ...settings, autoRotate: e.target.checked })}
                className="accent-[#136355] w-4 h-4"
              />
              <RotateCw className="w-3.5 h-3.5 text-[#136355]" />
              <span>{t.autoRotateLabel}</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#141B24] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.enableTiling}
                onChange={(e) => onChangeSettings({ ...settings, enableTiling: e.target.checked })}
                className="accent-[#136355] w-4 h-4"
              />
              <Grid2x2 className="w-3.5 h-3.5 text-[#A67016]" />
              <span>{t.enableTilingLabel}</span>
            </label>

            {nesting.tiledCount > 0 && (
              <span className="text-xs font-semibold text-[#A67016]">
                {t.tiledNote}: {nesting.tiledCount}
              </span>
            )}
          </div>
        </div>

        {/* Sheet Selector Tabs */}
        {nesting.sheets.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {nesting.sheets.map((sh, i) => (
              <button
                key={sh.sheetNumber}
                type="button"
                onClick={() => setActiveSheetIdx(i)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                  safeIdx === i
                    ? 'bg-[#136355] text-white border-[#136355]'
                    : sh.hasOversized
                      ? 'bg-[#FCEAEA] text-[#991B1B] border-[#F0B4B4]'
                      : 'bg-white text-[#4B5868] border-[#D9E0E7] hover:border-[#B8C4D0]'
                }`}
              >
                {t.sheetLabel} {sh.sheetNumber} · {sh.placements.length}
                {sh.hasOversized ? ' (!)' : ''}
              </button>
            ))}
          </div>
        )}

        {/* Interactive 2D Sheet SVG Blueprint */}
        {currentSheet && (
          <div className="bg-white border border-[#D9E0E7] rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-[#4B5868]">
              <div className="font-mono font-semibold text-[#141B24] dir-ltr">
                {t.sheetLabel} #{currentSheet.sheetNumber}: {formatDim(currentSheet.width, unit)} ×{' '}
                {formatDim(currentSheet.length, unit)} {unitLabel}
              </div>
              <div className="flex items-center gap-3">
                <span>
                  {t.utilization}: <strong className="font-mono">{currentSheet.utilizationPct.toFixed(1)}%</strong>
                </span>
                <span>
                  {t.totalCutLength}:{' '}
                  <strong className="font-mono">{(currentSheet.totalCutPerimeter / 1000).toFixed(2)} m</strong>
                </span>
              </div>
            </div>

            {currentSheet.hasOversized && (
              <div className="mb-3 flex items-center gap-2 rounded-md bg-[#FCEAEA] text-[#991B1B] px-3 py-2 text-xs font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{t.oversizedWarningBanner}</span>
              </div>
            )}

            <div className="w-full bg-[#F8FAFB] border border-[#E4EAF0] rounded-md p-4 flex items-center justify-center">
              <svg
                viewBox={`-50 -50 ${Math.max(currentSheet.width, currentSheet.usedWidth) + 100} ${Math.max(currentSheet.length, currentSheet.usedLength) + 100}`}
                className="w-full h-[540px]"
                preserveAspectRatio="xMidYMid meet"
                data-testid="nesting-sheet-svg"
              >
                {/* Sheet bed */}
                <rect
                  x={0}
                  y={0}
                  width={currentSheet.width}
                  height={currentSheet.length}
                  fill="#FFFFFF"
                  stroke="#94A3B8"
                  strokeWidth={Math.max(2, currentSheet.width * 0.003)}
                />

                {/* Margin boundary */}
                {settings.marginMm > 0 && (
                  <rect
                    x={settings.marginMm}
                    y={settings.marginMm}
                    width={Math.max(0, currentSheet.width - settings.marginMm * 2)}
                    height={Math.max(0, currentSheet.length - settings.marginMm * 2)}
                    fill="none"
                    stroke="#CBD5E1"
                    strokeWidth={Math.max(1.2, currentSheet.width * 0.0018)}
                    strokeDasharray="12,8"
                  />
                )}

                {/* Actual minimum used rectangle */}
                <rect
                  x={0}
                  y={0}
                  width={currentSheet.usedWidth}
                  height={currentSheet.usedLength}
                  fill="none"
                  stroke="#A67016"
                  strokeWidth={Math.max(1.8, currentSheet.width * 0.0025)}
                  strokeDasharray="18,10"
                />

                {/* Placed slice polygons */}
                {currentSheet.placements.map((p, idx) => {
                  const isSelected = p.sliceId === selectedSliceId;
                  const fillColor = p.oversized
                    ? '#F9D6D6'
                    : isSelected
                      ? '#FAF1DF'
                      : '#E5F2EF';
                  const strokeColor = p.oversized
                    ? '#B91C1C'
                    : isSelected
                      ? '#A67016'
                      : '#136355';
                  const sw = Math.max(1.5, currentSheet.width * 0.0022);
                  const flipY = (y: number) => currentSheet.length - y;
                  const labelX = p.x + p.placedWidth * 0.5;
                  const labelY = flipY(p.y + p.placedLength * 0.5);
                  const fs = Math.max(14, Math.min(38, Math.min(p.placedWidth, p.placedLength) * 0.14));

                  return (
                    <g
                      key={`${p.sliceId}-${idx}`}
                      onClick={() => onSelectSlice(p.sliceId)}
                      className="cursor-pointer"
                    >
                      {p.contours.map((cnt, ci) => {
                        const d =
                          cnt.points
                            .map((pt, pi) => `${pi === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${flipY(pt.y).toFixed(1)}`)
                            .join(' ') + ' Z';
                        return (
                          <path
                            key={ci}
                            d={d}
                            fill={cnt.isHole ? '#FFFFFF' : fillColor}
                            stroke={cnt.isHole ? '#2563EB' : strokeColor}
                            strokeWidth={sw}
                          />
                        );
                      })}
                      {showDowels &&
                        p.dowels.map((d, di) => (
                          <circle
                            key={di}
                            cx={d.x}
                            cy={flipY(d.y)}
                            r={Math.max(d.diameter * 0.5, 4)}
                            fill="#B91C1C"
                          />
                        ))}
                      <text
                        x={labelX}
                        y={labelY - fs * 0.25}
                        fontSize={fs}
                        fontFamily="IBM Plex Mono, monospace"
                        fontWeight="600"
                        textAnchor="middle"
                        fill={p.oversized ? '#991B1B' : '#141B24'}
                      >
                        #{p.sliceNumber}
                        {p.tileLabel ?? ''}
                      </text>
                      <text
                        x={labelX}
                        y={labelY + fs * 0.85}
                        fontSize={fs * 0.65}
                        fontFamily="IBM Plex Mono, monospace"
                        textAnchor="middle"
                        fill="#4B5868"
                      >
                        {p.thickness}mm
                      </text>
                    </g>
                  );
                })}

                {/* Width & Length edge annotations */}
                <text
                  x={currentSheet.width * 0.5}
                  y={-14}
                  fontSize={Math.max(16, currentSheet.width * 0.022)}
                  fontFamily="IBM Plex Mono, monospace"
                  textAnchor="middle"
                  fill="#4B5868"
                >
                  {formatDim(currentSheet.width, unit)} {unitLabel}
                </text>
                <text
                  x={-16}
                  y={currentSheet.length * 0.5}
                  fontSize={Math.max(16, currentSheet.width * 0.022)}
                  fontFamily="IBM Plex Mono, monospace"
                  textAnchor="middle"
                  fill="#4B5868"
                  transform={`rotate(-90 -16 ${currentSheet.length * 0.5})`}
                >
                  {formatDim(currentSheet.length, unit)} {unitLabel}
                </text>
              </svg>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
