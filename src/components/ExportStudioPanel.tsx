import { useMemo, useState } from 'react';
import { Box, Download, FileArchive, FileText, Square, Wrench, Sparkles } from 'lucide-react';
import type {
  ComputedSlice,
  DowelType,
  ExportFormat,
  Language,
  MachiningSettings,
  NestingResult,
  PackedMesh,
  SegmentedPart,
  SliceAxis,
  SliceGeometryMode,
  Vec3,
} from '../types/slicer';
import {
  downloadAllAsZip,
  generateDXF,
  generateGCode,
  generatePdfReportHTML,
  generateSVG,
  triggerFileDownload,
} from '../utils/exporters';
import { generateSummaryCSV, generateSummaryTXT } from '../utils/stlExporter';
import type { UndercutReportItem } from '../utils/undercutCheck';
import { I18N } from '../utils/i18n';

interface ExportStudioPanelProps {
  modelName: string;
  nesting: NestingResult;
  machining: MachiningSettings;
  onChangeMachining: (next: MachiningSettings) => void;
  lang: Language;
  slices: ComputedSlice[];
  axis: SliceAxis;
  parts: SegmentedPart[];
  undercuts: Record<string, UndercutReportItem>;
  sliceGeometryMode: SliceGeometryMode;
  onSliceGeometryModeChange: (mode: SliceGeometryMode) => void;
  packedMesh?: PackedMesh;
  targetSize?: Vec3;
  onCaptureExplodedSnapshot?: () => string | null;
}

export function ExportStudioPanel({
  modelName,
  nesting,
  machining,
  onChangeMachining,
  lang,
  slices,
  axis,
  parts,
  undercuts,
  sliceGeometryMode,
  onSliceGeometryModeChange,
  packedMesh,
  targetSize,
  onCaptureExplodedSnapshot,
}: ExportStudioPanelProps) {
  const t = I18N[lang];
  const [format, setFormat] = useState<ExportFormat>('dxf');
  const [sheetIdx, setSheetIdx] = useState(0);
  const [zipBusy, setZipBusy] = useState(false);

  const safeIdx = Math.min(sheetIdx, Math.max(0, nesting.sheets.length - 1));
  const currentSheet = nesting.sheets[safeIdx];

  const previewText = useMemo(() => {
    if (!currentSheet) return '';
    const raw =
      format === 'dxf'
        ? generateDXF(currentSheet, machining)
        : format === 'svg'
          ? generateSVG(currentSheet, machining)
          : generateGCode(currentSheet, machining);
    return raw.slice(0, 6500) + (raw.length > 6500 ? '\n\n... (preview truncated, full file downloads cleanly) ...' : '');
  }, [currentSheet, format, machining]);

  const handleDownloadCurrent = () => {
    if (!currentSheet) return;
    const safeBase = modelName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_') || 'maqta';
    const tag = `${safeBase}_sheet_${String(currentSheet.sheetNumber).padStart(2, '0')}`;
    if (format === 'dxf') {
      triggerFileDownload(generateDXF(currentSheet, machining), `${tag}.dxf`, 'application/dxf');
    } else if (format === 'svg') {
      triggerFileDownload(generateSVG(currentSheet, machining), `${tag}.svg`, 'image/svg+xml');
    } else {
      const ext = machining.mode === 'laser' ? 'gcode' : 'nc';
      triggerFileDownload(generateGCode(currentSheet, machining), `${tag}.${ext}`, 'text/plain');
    }
  };

  const handleDownloadZip = async () => {
    setZipBusy(true);
    try {
      const explodedImageDataUrl = onCaptureExplodedSnapshot?.() ?? null;
      await downloadAllAsZip(modelName, nesting, machining, lang, {
        slices,
        axis,
        parts,
        undercuts,
        explodedImageDataUrl,
        packedMesh,
        targetSize,
        sliceGeometryMode,
      });
    } finally {
      setZipBusy(false);
    }
  };

  const handleDownloadCsv = () => {
    const csv = generateSummaryCSV(modelName, axis, slices, parts, undercuts);
    triggerFileDownload(csv, `${modelName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_') || 'Model'}_summary.csv`, 'text/csv;charset=utf-8');
  };

  const handleDownloadTxt = () => {
    const txt = generateSummaryTXT(modelName, axis, slices, nesting, machining, parts, undercuts, lang);
    triggerFileDownload(txt, `${modelName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_') || 'Model'}_summary.txt`, 'text/plain;charset=utf-8');
  };

  const handleDownloadPdfReport = () => {
    const explodedImageDataUrl = onCaptureExplodedSnapshot?.() ?? null;
    const html = generatePdfReportHTML(modelName, nesting, machining, lang, {
      explodedImageDataUrl,
      slices,
      undercuts,
    });
    const filename = lang === 'ar' ? 'دليل_التجميع_المصور_PDF.html' : 'exploded_assembly_pdf_report.html';
    triggerFileDownload(html, filename, 'text/html;charset=utf-8');
  };

  return (
    <div className="h-full overflow-y-auto thin-scroll p-4 md:p-6 bg-[#F3F5F7]">
      <div className="max-w-[1280px] mx-auto space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-[#141B24]">{t.exportTitle}</h1>
            <p className="text-sm text-[#4B5868] mt-1">{t.exportSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white text-[#141B24] hover:bg-[#F3F5F7] cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[#136355]" />
              <span>{t.downloadCsvReport}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border border-[#D9E0E7] bg-white text-[#141B24] hover:bg-[#F3F5F7] cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[#4B5868]" />
              <span>{t.downloadTxtReport}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdfReport}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border border-[#136355]/40 bg-[#E5F2EF] text-[#0E4D42] hover:bg-[#D1E8E2] cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[#136355]" />
              <span>{t.downloadPdfReport}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCurrent}
              disabled={!currentSheet}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md border border-[#136355] bg-white text-[#136355] hover:bg-[#E5F2EF] disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {t.downloadCurrent} (.{format === 'gcode' ? (machining.mode === 'laser' ? 'gcode' : 'nc') : format})
              </span>
            </button>
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={zipBusy || nesting.sheets.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#136355] text-white hover:bg-[#0E4D42] disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <FileArchive className="w-3.5 h-3.5" />
              <span>{zipBusy ? '...' : t.downloadAllZip}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-5 items-start">
          {/* Machining Parameters Card */}
          <div className="bg-white border border-[#D9E0E7] rounded-lg p-4 space-y-4">
            {/* CNC vs Laser segmented toggle */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3F5F7] rounded-md">
              <button
                type="button"
                onClick={() => onChangeMachining({ ...machining, mode: 'cnc' })}
                className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded cursor-pointer ${
                  machining.mode === 'cnc'
                    ? 'bg-white text-[#136355] shadow-xs'
                    : 'text-[#4B5868] hover:text-[#141B24]'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>{t.modeCnc}</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeMachining({ ...machining, mode: 'laser' })}
                className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded cursor-pointer ${
                  machining.mode === 'laser'
                    ? 'bg-white text-[#136355] shadow-xs'
                    : 'text-[#4B5868] hover:text-[#141B24]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t.modeLaser}</span>
              </button>
            </div>

            {/* 3D Carved CNC vs 2D Flat Laser slice geometry toggle */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#4B5868]">{t.sliceModeLabel}</div>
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
              <p className="text-[10px] leading-snug text-[#667587]">
                {sliceGeometryMode === '3d_relief' ? t.sliceModeHint3D : t.sliceModeHint2D}
              </p>
            </div>

            {machining.mode === 'cnc' ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tool-dia" className="block text-[11px] text-[#667587] mb-1">
                    {t.toolDiameter} (mm)
                  </label>
                  <input
                    id="tool-dia"
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={machining.toolDiameterMm}
                    onChange={(e) => onChangeMachining({ ...machining, toolDiameterMm: Number(e.target.value) || 3 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
                <div>
                  <label htmlFor="step-down" className="block text-[11px] text-[#667587] mb-1">
                    {t.stepDown} (mm)
                  </label>
                  <input
                    id="step-down"
                    type="number"
                    min={1}
                    step={1}
                    value={machining.stepDownMm}
                    onChange={(e) => onChangeMachining({ ...machining, stepDownMm: Number(e.target.value) || 6 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
                <div>
                  <label htmlFor="feed-rate" className="block text-[11px] text-[#667587] mb-1">
                    {t.feedRate}
                  </label>
                  <input
                    id="feed-rate"
                    type="number"
                    min={50}
                    step={100}
                    value={machining.feedRateMmMin}
                    onChange={(e) => onChangeMachining({ ...machining, feedRateMmMin: Number(e.target.value) || 1200 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
                <div>
                  <label htmlFor="plunge-rate" className="block text-[11px] text-[#667587] mb-1">
                    {t.plungeRate}
                  </label>
                  <input
                    id="plunge-rate"
                    type="number"
                    min={50}
                    step={50}
                    value={machining.plungeRateMmMin}
                    onChange={(e) => onChangeMachining({ ...machining, plungeRateMmMin: Number(e.target.value) || 600 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
                <div>
                  <label htmlFor="spindle-rpm" className="block text-[11px] text-[#667587] mb-1">
                    {t.spindleRpm}
                  </label>
                  <input
                    id="spindle-rpm"
                    type="number"
                    min={1000}
                    step={1000}
                    value={machining.spindleRpm}
                    onChange={(e) => onChangeMachining({ ...machining, spindleRpm: Number(e.target.value) || 16000 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
                <div>
                  <label htmlFor="safe-z" className="block text-[11px] text-[#667587] mb-1">
                    {t.safeZ} (mm)
                  </label>
                  <input
                    id="safe-z"
                    type="number"
                    min={5}
                    step={5}
                    value={machining.safeZMm}
                    onChange={(e) => onChangeMachining({ ...machining, safeZMm: Number(e.target.value) || 15 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="laser-power" className="block text-[11px] text-[#667587] mb-1">
                    {t.laserPower}
                  </label>
                  <input
                    id="laser-power"
                    type="number"
                    min={5}
                    max={100}
                    value={machining.laserPowerPct}
                    onChange={(e) => onChangeMachining({ ...machining, laserPowerPct: Number(e.target.value) || 80 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
                <div>
                  <label htmlFor="laser-speed" className="block text-[11px] text-[#667587] mb-1">
                    {t.laserSpeed}
                  </label>
                  <input
                    id="laser-speed"
                    type="number"
                    min={1}
                    max={500}
                    value={machining.laserSpeedMmS}
                    onChange={(e) => onChangeMachining({ ...machining, laserSpeedMmS: Number(e.target.value) || 15 })}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-[#D9E0E7] rounded-md dir-ltr"
                  />
                </div>
              </div>
            )}

            <hr className="border-[#EAEFF3]" />

            {/* Common Toggles */}
            <div className="space-y-2.5">
              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                <span>{t.dowelsToggle}</span>
                <input
                  type="checkbox"
                  checked={machining.dowelsEnabled}
                  onChange={(e) => onChangeMachining({ ...machining, dowelsEnabled: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>

              {machining.dowelsEnabled && (
                <div className="space-y-2 ps-2">
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#F3F5F7] rounded-md">
                    {(['cylindrical', 'conical'] as DowelType[]).map((dt) => (
                      <button
                        key={dt}
                        type="button"
                        onClick={() => onChangeMachining({ ...machining, dowelType: dt })}
                        className={`py-1 text-[10px] font-semibold rounded cursor-pointer ${
                          machining.dowelType === dt
                            ? 'bg-white text-[#136355] shadow-xs'
                            : 'text-[#4B5868] hover:text-[#141B24]'
                        }`}
                      >
                        {dt === 'cylindrical' ? t.dowelCylindrical : t.dowelConical}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="dowel-dia" className="block text-[10px] text-[#667587] mb-0.5">
                        {t.dowelDiameter} (mm)
                      </label>
                      <input
                        id="dowel-dia"
                        type="number"
                        min={3}
                        max={40}
                        value={machining.dowelDiameterMm}
                        onChange={(e) => onChangeMachining({ ...machining, dowelDiameterMm: Number(e.target.value) || 8 })}
                        className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                      />
                    </div>
                    <div>
                      <label htmlFor="dowel-tol" className="block text-[10px] text-[#667587] mb-0.5">
                        {t.toleranceLabel} (mm)
                      </label>
                      <input
                        id="dowel-tol"
                        type="number"
                        min={0}
                        max={3}
                        step={0.1}
                        value={machining.dowelToleranceMm}
                        onChange={(e) => onChangeMachining({ ...machining, dowelToleranceMm: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                      />
                    </div>
                    <div>
                      <label htmlFor="dowel-depth" className="block text-[10px] text-[#667587] mb-0.5">
                        {t.dowelDepth} (mm)
                      </label>
                      <input
                        id="dowel-depth"
                        type="number"
                        min={2}
                        max={200}
                        value={machining.dowelDepthMm}
                        onChange={(e) => onChangeMachining({ ...machining, dowelDepthMm: Math.max(2, Number(e.target.value) || 15) })}
                        className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                      />
                    </div>
                    <div>
                      <label htmlFor="dowel-margin" className="block text-[10px] text-[#667587] mb-0.5">
                        {t.dowelEdgeMargin} (mm)
                      </label>
                      <input
                        id="dowel-margin"
                        type="number"
                        min={5}
                        max={100}
                        value={machining.dowelEdgeMarginMm}
                        onChange={(e) => onChangeMachining({ ...machining, dowelEdgeMarginMm: Math.max(5, Number(e.target.value) || 15) })}
                        className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="dowel-count" className="block text-[10px] text-[#667587] mb-0.5">
                      {t.dowelCountLabel}
                    </label>
                    <select
                      id="dowel-count"
                      value={machining.dowelCount}
                      onChange={(e) => onChangeMachining({ ...machining, dowelCount: Number(e.target.value) === 3 ? 3 : 2 })}
                      className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded bg-white"
                    >
                      <option value={2}>2</option>
                      <option value={3}>3</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Mortise & Tenon Anti-Rotation Keys */}
              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer pt-1">
                <span>{t.mortiseToggle}</span>
                <input
                  type="checkbox"
                  checked={machining.mortiseEnabled}
                  onChange={(e) => onChangeMachining({ ...machining, mortiseEnabled: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>

              {machining.mortiseEnabled && (
                <div className="grid grid-cols-2 gap-2 ps-2">
                  <div>
                    <label className="block text-[10px] text-[#667587] mb-0.5">{t.mortiseWidth} (mm)</label>
                    <input
                      type="number"
                      min={6}
                      max={60}
                      value={machining.mortiseWidthMm}
                      onChange={(e) => onChangeMachining({ ...machining, mortiseWidthMm: Math.max(6, Number(e.target.value) || 16) })}
                      className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#667587] mb-0.5">{t.mortiseLength} (mm)</label>
                    <input
                      type="number"
                      min={10}
                      max={120}
                      value={machining.mortiseLengthMm}
                      onChange={(e) => onChangeMachining({ ...machining, mortiseLengthMm: Math.max(10, Number(e.target.value) || 38) })}
                      className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#667587] mb-0.5">{t.mortiseDepth} (mm)</label>
                    <input
                      type="number"
                      min={3}
                      max={120}
                      value={machining.mortiseDepthMm}
                      onChange={(e) => onChangeMachining({ ...machining, mortiseDepthMm: Math.max(3, Number(e.target.value) || 16) })}
                      className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#667587] mb-0.5">{t.toleranceLabel} (mm)</label>
                    <input
                      type="number"
                      min={0}
                      max={3}
                      step={0.1}
                      value={machining.mortiseToleranceMm}
                      onChange={(e) => onChangeMachining({ ...machining, mortiseToleranceMm: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                    />
                  </div>
                </div>
              )}

              {/* Double-Sided Flip Frame */}
              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                <span>{t.doubleSidedFrameToggle}</span>
                <input
                  type="checkbox"
                  checked={machining.doubleSidedFrameEnabled}
                  onChange={(e) => onChangeMachining({ ...machining, doubleSidedFrameEnabled: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>

              {machining.doubleSidedFrameEnabled && (
                <div className="ps-2">
                  <label className="block text-[10px] text-[#667587] mb-0.5">{t.flipFrameMargin} (mm)</label>
                  <input
                    type="number"
                    min={12}
                    max={80}
                    value={machining.flipFrameMarginMm}
                    onChange={(e) => onChangeMachining({ ...machining, flipFrameMarginMm: Math.max(12, Number(e.target.value) || 24) })}
                    className="w-full px-2 py-1 text-xs font-mono border border-[#D9E0E7] rounded dir-ltr"
                  />
                </div>
              )}

              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                <span>{t.engraveGlueFace}</span>
                <input
                  type="checkbox"
                  checked={machining.engraveHiddenGlueFace}
                  onChange={(e) => onChangeMachining({ ...machining, engraveHiddenGlueFace: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>

              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                <span>{t.groundToZ0Label}</span>
                <input
                  type="checkbox"
                  checked={machining.exportGroundToZ0}
                  onChange={(e) => onChangeMachining({ ...machining, exportGroundToZ0: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>

              {machining.mode === 'cnc' && (
                <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                  <span>{t.tabsToggle}</span>
                  <input
                    type="checkbox"
                    checked={machining.tabsEnabled}
                    onChange={(e) => onChangeMachining({ ...machining, tabsEnabled: e.target.checked })}
                    className="accent-[#136355] w-4 h-4"
                  />
                </label>
              )}

              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                <span>{t.engraveLabels}</span>
                <input
                  type="checkbox"
                  checked={machining.engraveLabels}
                  onChange={(e) => onChangeMachining({ ...machining, engraveLabels: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>

              <label className="flex items-center justify-between text-xs font-medium text-[#141B24] cursor-pointer">
                <span>{t.cutInnerFirst}</span>
                <input
                  type="checkbox"
                  checked={machining.cutInnerFirst}
                  onChange={(e) => onChangeMachining({ ...machining, cutInnerFirst: e.target.checked })}
                  className="accent-[#136355] w-4 h-4"
                />
              </label>
            </div>
          </div>

          {/* Live Code Preview Panel */}
          <div className="bg-white border border-[#D9E0E7] rounded-lg overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-[#D9E0E7] flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFB]">
              <div className="flex items-center gap-1 p-0.5 bg-[#EAEFF3] rounded-md">
                {(['dxf', 'svg', 'gcode'] as ExportFormat[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFormat(f)}
                    className={`px-3 py-1 text-xs font-mono font-semibold uppercase rounded cursor-pointer ${
                      format === f ? 'bg-white text-[#136355] shadow-xs' : 'text-[#4B5868] hover:text-[#141B24]'
                    }`}
                  >
                    {f === 'gcode' ? 'G-Code' : f.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="export-sheet-select" className="text-xs text-[#667587]">
                  {t.previewLabel}:
                </label>
                <select
                  id="export-sheet-select"
                  value={safeIdx}
                  onChange={(e) => setSheetIdx(Number(e.target.value))}
                  className="px-2.5 py-1 text-xs font-medium bg-white border border-[#D9E0E7] rounded-md"
                >
                  {nesting.sheets.map((sh, i) => (
                    <option key={sh.sheetNumber} value={i}>
                      {t.sheetLabel} #{sh.sheetNumber} ({sh.width}×{sh.length}mm)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <pre
              className="p-4 text-[12px] leading-relaxed font-mono bg-[#141B24] text-[#D7E3DF] overflow-auto max-h-[540px] dir-ltr text-left"
              data-testid="export-code-preview"
            >
              {previewText}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
