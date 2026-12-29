import JSZip from 'jszip';
import type {
  ComputedSlice,
  Contour2D,
  Language,
  MachiningSettings,
  NestingResult,
  NestingSheet,
  PackedMesh,
  PlacedSlice,
  SegmentedPart,
  SliceAxis,
  SliceGeometryMode,
  Vec2,
  Vec3,
} from '../types/slicer';
import {
  buildSliceStlFilename,
  exportPackedMeshToBinarySTL,
  exportSliceToBinarySTL,
  generateSummaryCSV,
  generateSummaryTXT,
} from './stlExporter';
import { export3DSlabToBinarySTL } from './slabClipper3D';

function fmt(n: number, decimals = 3): string {
  return Number.isFinite(n) ? n.toFixed(decimals) : '0.000';
}

/**
 * Generates an industry-standard AutoCAD R12 (AC1009) ASCII DXF file
 * compatible with Aspire, VCarve, ArtCAM, LightBurn, RDWorks, and Mach3.
 */
export function generateDXF(
  sheet: NestingSheet,
  machining: MachiningSettings
): string {
  const lines: string[] = [];
  const push = (...vals: Array<string | number>) => {
    for (const v of vals) lines.push(String(v));
  };

  // HEADER
  push(0, 'SECTION', 2, 'HEADER');
  push(9, '$ACADVER', 1, 'AC1009');
  push(9, '$INSUNITS', 70, 4); // Millimeters
  push(9, '$EXTMIN', 10, 0, 20, 0, 30, 0);
  push(9, '$EXTMAX', 10, fmt(sheet.width, 2), 20, fmt(sheet.length, 2), 30, 0);
  push(0, 'ENDSEC');

  // TABLES (Layers)
  push(0, 'SECTION', 2, 'TABLES');
  push(0, 'TABLE', 2, 'LAYER', 70, 9);
  const addLayer = (name: string, colorIndex: number) => {
    push(0, 'LAYER', 2, name, 70, 0, 62, colorIndex, 6, 'CONTINUOUS');
  };
  addLayer('SHEET_BORDER', 8);       // Gray
  addLayer('CUT_OUTER', 7);          // Black/White
  addLayer('CUT_INNER', 5);          // Blue
  addLayer('DOWEL_HOLES', 1);        // Red
  addLayer('MORTISE_JOINTS', 6);     // Magenta
  addLayer('HOLLOW_CAVITY', 4);      // Cyan
  addLayer('FLIP_FRAME', 2);         // Yellow
  addLayer('ENGRAVE_LABELS', 3);     // Green
  addLayer('PART_ID_GLUEFACE', 30);  // Orange
  push(0, 'ENDTAB', 0, 'ENDSEC');

  // ENTITIES
  push(0, 'SECTION', 2, 'ENTITIES');

  const emitPolyline = (layer: string, pts: Vec2[], closed = true) => {
    if (pts.length < 2) return;
    push(0, 'POLYLINE', 8, layer, 66, 1, 70, closed ? 1 : 0);
    for (const p of pts) {
      push(0, 'VERTEX', 8, layer, 10, fmt(p.x, 3), 20, fmt(p.y, 3), 30, 0);
    }
    push(0, 'SEQEND');
  };

  // Sheet boundary rectangle
  emitPolyline('SHEET_BORDER', [
    { x: 0, y: 0 },
    { x: sheet.width, y: 0 },
    { x: sheet.width, y: sheet.length },
    { x: 0, y: sheet.length },
  ]);

  // Optional Double-Sided Machining Flip Frame (4 symmetric 180° flip dowels)
  if (machining.doubleSidedFrameEnabled) {
    const fm = Math.max(12, machining.flipFrameMarginMm || 24);
    const fx0 = fm * 0.5;
    const fy0 = fm * 0.5;
    const fx1 = Math.max(fx0 + 10, sheet.width - fm * 0.5);
    const fy1 = Math.max(fy0 + 10, sheet.length - fm * 0.5);
    emitPolyline('FLIP_FRAME', [
      { x: fx0, y: fy0 },
      { x: fx1, y: fy0 },
      { x: fx1, y: fy1 },
      { x: fx0, y: fy1 },
    ]);
    const flipR = Math.max(4, (machining.dowelDiameterMm || 10) * 0.5);
    const cx = sheet.width * 0.5;
    const cy = sheet.length * 0.5;
    for (const [dx, dy] of [[fx0, cy], [fx1, cy], [cx, fy0], [cx, fy1]]) {
      push(0, 'CIRCLE', 8, 'FLIP_FRAME', 10, fmt(dx, 3), 20, fmt(dy, 3), 30, 0, 40, fmt(flipR, 3));
    }
  }

  for (const placed of sheet.placements) {
    const ordered = machining.cutInnerFirst
      ? [
          ...placed.contours.filter((c) => c.isHole),
          ...placed.contours.filter((c) => !c.isHole),
        ]
      : placed.contours;

    for (const cnt of ordered) {
      const layer = cnt.isHole ? (cnt.depth === 1 && cnt.points.length === 4 ? 'HOLLOW_CAVITY' : 'CUT_INNER') : 'CUT_OUTER';
      emitPolyline(layer, cnt.points, true);
    }

    if (machining.dowelsEnabled) {
      for (const d of placed.dowels) {
        const effDia = d.effectiveDiameter ?? d.diameter;
        push(
          0, 'CIRCLE',
          8, 'DOWEL_HOLES',
          10, fmt(d.x, 3),
          20, fmt(d.y, 3),
          30, 0,
          40, fmt(effDia * 0.5, 3)
        );
      }
    }

    if (machining.mortiseEnabled) {
      const mw = Math.max(6, machining.mortiseWidthMm + machining.mortiseToleranceMm);
      const ml = Math.max(10, machining.mortiseLengthMm + machining.mortiseToleranceMm);
      const mx = placed.x + placed.placedWidth * 0.5;
      const my = placed.y + placed.placedLength * 0.3;
      emitPolyline('MORTISE_JOINTS', [
        { x: mx - ml * 0.5, y: my - mw * 0.5 },
        { x: mx + ml * 0.5, y: my - mw * 0.5 },
        { x: mx + ml * 0.5, y: my + mw * 0.5 },
        { x: mx - ml * 0.5, y: my + mw * 0.5 },
      ]);
    }

    if (machining.engraveLabels || machining.engraveHiddenGlueFace) {
      const lx = placed.x + placed.placedWidth * 0.5;
      const ly = placed.y + placed.placedLength * 0.5;
      const textHeight = Math.max(8, Math.min(20, Math.min(placed.placedWidth, placed.placedLength) * 0.1));
      const label = `#${placed.sliceNumber}${placed.tileLabel ?? ''}-${placed.thickness}mm`;
      const targetLayer = machining.engraveHiddenGlueFace ? 'PART_ID_GLUEFACE' : 'ENGRAVE_LABELS';
      push(
        0, 'TEXT',
        8, targetLayer,
        10, fmt(lx, 2),
        20, fmt(ly, 2),
        30, 0,
        40, fmt(textHeight, 1),
        1, label,
        72, 1,
        11, fmt(lx, 2),
        21, fmt(ly, 2),
        31, 0
      );
    }
  }

  push(0, 'ENDSEC', 0, 'EOF');
  return lines.join('\n') + '\n';
}

function contourToSvgPath(cnt: Contour2D, sheetLength: number): string {
  if (cnt.points.length < 2) return '';
  const d: string[] = [];
  const flipY = (y: number) => sheetLength - y;
  d.push(`M ${fmt(cnt.points[0].x, 2)} ${fmt(flipY(cnt.points[0].y), 2)}`);
  for (let i = 1; i < cnt.points.length; i++) {
    d.push(`L ${fmt(cnt.points[i].x, 2)} ${fmt(flipY(cnt.points[i].y), 2)}`);
  }
  d.push('Z');
  return d.join(' ');
}

/**
 * Generates exact physical-millimeter SVG suitable for Laser Cutters
 * (LightBurn, Glowforge, xTool, RDWorks, CorelDRAW, Illustrator).
 */
export function generateSVG(
  sheet: NestingSheet,
  machining: MachiningSettings
): string {
  const flipY = (y: number) => sheet.length - y;
  const strokeW = machining.mode === 'laser' ? '0.2' : '0.8';
  const parts: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(sheet.width, 1)}mm" height="${fmt(sheet.length, 1)}mm" viewBox="0 0 ${fmt(sheet.width, 1)} ${fmt(sheet.length, 1)}">`,
    `  <!-- Generated by Maqta' 3D Slicer | Sheet ${sheet.sheetNumber} (${sheet.width}x${sheet.length}mm) -->`,
    `  <g id="SHEET_BORDER" fill="none" stroke="#999999" stroke-width="0.5" stroke-dasharray="6,4">`,
    `    <rect x="0" y="0" width="${fmt(sheet.width, 1)}" height="${fmt(sheet.length, 1)}" />`,
    `  </g>`,
  ];

  const innerPaths: string[] = [];
  const cavityPaths: string[] = [];
  const outerPaths: string[] = [];
  const dowelEls: string[] = [];
  const mortiseEls: string[] = [];
  const flipEls: string[] = [];
  const labelEls: string[] = [];

  if (machining.doubleSidedFrameEnabled) {
    const fm = Math.max(12, machining.flipFrameMarginMm || 24);
    const fx0 = fm * 0.5;
    const fy0 = fm * 0.5;
    const fw = Math.max(10, sheet.width - fm);
    const fh = Math.max(10, sheet.length - fm);
    flipEls.push(`    <rect x="${fmt(fx0, 1)}" y="${fmt(fy0, 1)}" width="${fmt(fw, 1)}" height="${fmt(fh, 1)}" />`);
    const flipR = Math.max(4, (machining.dowelDiameterMm || 10) * 0.5);
    const cx = sheet.width * 0.5;
    const cy = sheet.length * 0.5;
    for (const [dx, dy] of [[fx0, cy], [fx0 + fw, cy], [cx, fy0], [cx, fy0 + fh]]) {
      flipEls.push(`    <circle cx="${fmt(dx, 1)}" cy="${fmt(flipY(dy), 1)}" r="${fmt(flipR, 1)}" />`);
    }
  }

  for (const placed of sheet.placements) {
    for (const cnt of placed.contours) {
      const p = contourToSvgPath(cnt, sheet.length);
      if (cnt.isHole) {
        if (cnt.depth === 1 && cnt.points.length === 4) {
          cavityPaths.push(`    <path d="${p}" />`);
        } else {
          innerPaths.push(`    <path d="${p}" />`);
        }
      } else {
        outerPaths.push(`    <path d="${p}" />`);
      }
    }
    if (machining.dowelsEnabled) {
      for (const d of placed.dowels) {
        const effDia = d.effectiveDiameter ?? d.diameter;
        dowelEls.push(
          `    <circle cx="${fmt(d.x, 2)}" cy="${fmt(flipY(d.y), 2)}" r="${fmt(effDia * 0.5, 2)}" />`
        );
      }
    }
    if (machining.mortiseEnabled) {
      const mw = Math.max(6, machining.mortiseWidthMm + machining.mortiseToleranceMm);
      const ml = Math.max(10, machining.mortiseLengthMm + machining.mortiseToleranceMm);
      const mx = placed.x + placed.placedWidth * 0.5 - ml * 0.5;
      const my = flipY(placed.y + placed.placedLength * 0.3 + mw * 0.5);
      mortiseEls.push(`    <rect x="${fmt(mx, 1)}" y="${fmt(my, 1)}" width="${fmt(ml, 1)}" height="${fmt(mw, 1)}" />`);
    }
    if (machining.engraveLabels || machining.engraveHiddenGlueFace) {
      const lx = placed.x + placed.placedWidth * 0.5;
      const ly = flipY(placed.y + placed.placedLength * 0.5);
      const fs = Math.max(8, Math.min(22, Math.min(placed.placedWidth, placed.placedLength) * 0.1));
      const label = `#${placed.sliceNumber}${placed.tileLabel ?? ''} (${placed.thickness}mm)`;
      labelEls.push(
        `    <text x="${fmt(lx, 1)}" y="${fmt(ly, 1)}" font-size="${fmt(fs, 1)}" font-family="sans-serif" text-anchor="middle" dominant-baseline="middle">${label}</text>`
      );
    }
  }

  if (flipEls.length > 0) {
    parts.push(`  <g id="FLIP_FRAME" fill="none" stroke="#B45309" stroke-width="${strokeW}" stroke-dasharray="4,3">`);
    parts.push(...flipEls, `  </g>`);
  }
  if (cavityPaths.length > 0) {
    parts.push(`  <g id="HOLLOW_CAVITY" fill="none" stroke="#0891B2" stroke-width="${strokeW}">`);
    parts.push(...cavityPaths, `  </g>`);
  }
  if (innerPaths.length > 0) {
    parts.push(`  <g id="CUT_INNER" fill="none" stroke="#0066CC" stroke-width="${strokeW}">`);
    parts.push(...innerPaths, `  </g>`);
  }
  if (outerPaths.length > 0) {
    parts.push(`  <g id="CUT_OUTER" fill="none" stroke="#000000" stroke-width="${strokeW}">`);
    parts.push(...outerPaths, `  </g>`);
  }
  if (dowelEls.length > 0) {
    parts.push(`  <g id="DOWEL_HOLES" fill="none" stroke="#CC0000" stroke-width="${strokeW}">`);
    parts.push(...dowelEls, `  </g>`);
  }
  if (mortiseEls.length > 0) {
    parts.push(`  <g id="MORTISE_JOINTS" fill="none" stroke="#9333EA" stroke-width="${strokeW}">`);
    parts.push(...mortiseEls, `  </g>`);
  }
  if (labelEls.length > 0) {
    const labelId = machining.engraveHiddenGlueFace ? 'PART_ID_GLUEFACE' : 'ENGRAVE_LABELS';
    parts.push(`  <g id="${labelId}" fill="${machining.engraveHiddenGlueFace ? '#EA580C' : '#008844'}" stroke="none">`);
    parts.push(...labelEls, `  </g>`);
  }

  parts.push(`</svg>`);
  return parts.join('\n') + '\n';
}

/**
 * Generates multi-pass CNC router G-Code (`.nc`) or laser G-Code (`.gcode`)
 * with safe Z retracts, inner-before-outer ordering, dowel passes, and holding tabs.
 */
export function generateGCode(
  sheet: NestingSheet,
  machining: MachiningSettings
): string {
  const isLaser = machining.mode === 'laser';
  const lines: string[] = [
    `(Maqta' 3D Slicer - ${isLaser ? 'Laser Cutter' : 'CNC Router'})`,
    `(Sheet ${sheet.sheetNumber}: ${sheet.width}mm x ${sheet.length}mm)`,
    `(Min Used Footprint: ${sheet.usedWidth}mm x ${sheet.usedLength}mm)`,
    `(Slices on sheet: ${sheet.placements.length})`,
    'G21 (Units: mm)',
    'G90 (Absolute positioning)',
    'G17 (XY Plane)',
  ];

  const feed = Math.max(10, isLaser ? machining.laserSpeedMmS * 60 : machining.feedRateMmMin);
  const plunge = Math.max(10, machining.plungeRateMmMin);
  const safeZ = Math.max(2, machining.safeZMm);

  if (isLaser) {
    const sVal = Math.round((Math.min(100, Math.max(0, machining.laserPowerPct)) / 100) * 1000);
    lines.push('M5 (Laser off)', `G0 F${Math.round(feed * 1.5)}`);
    const cutLoop = (pts: Vec2[]) => {
      if (pts.length < 2) return;
      lines.push(`G0 X${fmt(pts[0].x, 2)} Y${fmt(pts[0].y, 2)}`);
      lines.push(`M3 S${sVal}`);
      for (let i = 1; i < pts.length; i++) {
        lines.push(`G1 X${fmt(pts[i].x, 2)} Y${fmt(pts[i].y, 2)} F${Math.round(feed)}`);
      }
      lines.push(`G1 X${fmt(pts[0].x, 2)} Y${fmt(pts[0].y, 2)} F${Math.round(feed)}`);
      lines.push('M5');
    };

    for (const placed of sheet.placements) {
      lines.push(``, `(--- Slice #${placed.sliceNumber}${placed.tileLabel ?? ''} T=${placed.thickness}mm ---)`);
      if (machining.dowelsEnabled) {
        for (const d of placed.dowels) {
          const r = d.diameter * 0.5;
          const segs = 12;
          const circle: Vec2[] = [];
          for (let i = 0; i < segs; i++) {
            const a = (i / segs) * Math.PI * 2;
            circle.push({ x: d.x + Math.cos(a) * r, y: d.y + Math.sin(a) * r });
          }
          lines.push('(Dowel hole)');
          cutLoop(circle);
        }
      }
      const ordered = machining.cutInnerFirst
        ? [...placed.contours.filter((c) => c.isHole), ...placed.contours.filter((c) => !c.isHole)]
        : placed.contours;
      for (const cnt of ordered) {
        lines.push(cnt.isHole ? '(Inner contour)' : '(Outer contour)');
        cutLoop(cnt.points);
      }
    }
    lines.push('', 'M5', 'G0 X0 Y0', 'M30 (End program)');
    return lines.join('\n') + '\n';
  }

  // CNC Router multi-pass mode
  lines.push(
    `M3 S${Math.max(0, Math.round(machining.spindleRpm))} (Spindle on)`,
    `G0 Z${fmt(safeZ, 2)}`
  );

  const emitCncContour = (pts: Vec2[], totalDepth: number, useTabs: boolean) => {
    if (pts.length < 2) return;
    const step = Math.max(0.5, machining.stepDownMm);
    const passes = Math.max(1, Math.ceil(totalDepth / step));

    // Determine segment indices that carry holding tabs on the final pass
    const tabIndices = new Set<number>();
    if (useTabs && machining.tabsEnabled && machining.tabCount > 0 && pts.length >= 6) {
      const stride = Math.max(1, Math.floor(pts.length / machining.tabCount));
      for (let t = 0; t < machining.tabCount; t++) {
        tabIndices.add((t * stride) % pts.length);
      }
    }

    for (let pass = 1; pass <= passes; pass++) {
      const z = -Math.min(totalDepth, pass * step);
      const isFinalPass = pass === passes;
      lines.push(`(Pass ${pass}/${passes}, Z=${fmt(z, 2)}mm)`);
      lines.push(`G0 X${fmt(pts[0].x, 2)} Y${fmt(pts[0].y, 2)}`);
      lines.push(`G1 Z${fmt(z, 2)} F${Math.round(plunge)}`);

      for (let i = 1; i <= pts.length; i++) {
        const pt = pts[i % pts.length];
        if (isFinalPass && tabIndices.has(i % pts.length)) {
          const tabZ = Math.min(0, z + machining.tabHeightMm);
          lines.push(`G1 Z${fmt(tabZ, 2)} F${Math.round(plunge)} (Tab lift)`);
          lines.push(`G1 X${fmt(pt.x, 2)} Y${fmt(pt.y, 2)} F${Math.round(feed)}`);
          lines.push(`G1 Z${fmt(z, 2)} F${Math.round(plunge)}`);
        } else {
          lines.push(`G1 X${fmt(pt.x, 2)} Y${fmt(pt.y, 2)} F${Math.round(feed)}`);
        }
      }
      lines.push(`G0 Z${fmt(safeZ, 2)}`);
    }
  };

    for (const placed of sheet.placements) {
      lines.push(``, `(--- Slice #${placed.sliceNumber}${placed.tileLabel ?? ''} | Thickness: ${placed.thickness}mm ---)`);
      if (machining.dowelsEnabled && placed.dowels.length > 0) {
        const dowelDepth = Math.min(
          placed.thickness,
          Math.max(1, machining.dowelDepthMm || placed.thickness * 0.8)
        );
        for (const d of placed.dowels) {
          const effDia = d.effectiveDiameter ?? d.diameter;
          lines.push(`(DOWEL_HOLES ${d.tapered ? 'CONICAL' : 'CYL'} D=${fmt(effDia, 2)}mm, Depth=${fmt(dowelDepth, 1)}mm)`);
          const r = Math.max(0.5, (effDia - machining.toolDiameterMm) * 0.5);
          if (r <= 0.4) {
            lines.push(`G0 X${fmt(d.x, 2)} Y${fmt(d.y, 2)}`);
            lines.push(`G1 Z${fmt(-dowelDepth, 2)} F${Math.round(plunge)}`);
            lines.push(`G0 Z${fmt(safeZ, 2)}`);
          } else {
            const segs = 12;
            const circle: Vec2[] = [];
            for (let i = 0; i < segs; i++) {
              const a = (i / segs) * Math.PI * 2;
              circle.push({ x: d.x + Math.cos(a) * r, y: d.y + Math.sin(a) * r });
            }
            emitCncContour(circle, dowelDepth, false);
          }
        }
      }

      if (machining.mortiseEnabled) {
        const mw = Math.max(6, machining.mortiseWidthMm + machining.mortiseToleranceMm);
        const ml = Math.max(10, machining.mortiseLengthMm + machining.mortiseToleranceMm);
        const md = Math.min(placed.thickness, Math.max(2, machining.mortiseDepthMm));
        const mx = placed.x + placed.placedWidth * 0.5;
        const my = placed.y + placed.placedLength * 0.3;
        lines.push(`(MORTISE_JOINTS ${fmt(ml, 1)}x${fmt(mw, 1)}mm Depth=${fmt(md, 1)}mm)`);
        emitCncContour(
          [
            { x: mx - ml * 0.5, y: my - mw * 0.5 },
            { x: mx + ml * 0.5, y: my - mw * 0.5 },
            { x: mx + ml * 0.5, y: my + mw * 0.5 },
            { x: mx - ml * 0.5, y: my + mw * 0.5 },
          ],
          md,
          false
        );
      }

      if (machining.engraveHiddenGlueFace) {
        lines.push(`(PART_ID_GLUEFACE #${placed.sliceNumber}${placed.tileLabel ?? ''} T=${placed.thickness}mm)`);
      }

      const ordered = machining.cutInnerFirst
        ? [...placed.contours.filter((c) => c.isHole), ...placed.contours.filter((c) => !c.isHole)]
        : placed.contours;

      for (const cnt of ordered) {
        const isCav = cnt.isHole && cnt.depth === 1 && cnt.points.length === 4;
        lines.push(isCav ? '(HOLLOW_CAVITY)' : cnt.isHole ? '(Inner cutout)' : '(Outer profile)');
        emitCncContour(cnt.points, placed.thickness, !cnt.isHole);
      }
    }

    if (machining.doubleSidedFrameEnabled) {
      const fm = Math.max(12, machining.flipFrameMarginMm || 24);
      const fx0 = fm * 0.5;
      const fy0 = fm * 0.5;
      const fx1 = Math.max(fx0 + 10, sheet.width - fm * 0.5);
      const fy1 = Math.max(fy0 + 10, sheet.length - fm * 0.5);
      lines.push('', '(FLIP_FRAME 180-deg symmetric alignment)');
      emitCncContour(
        [
          { x: fx0, y: fy0 },
          { x: fx1, y: fy0 },
          { x: fx1, y: fy1 },
          { x: fx0, y: fy1 },
        ],
        Math.min(12, machining.dowelDepthMm || 10),
        false
      );
    }

    lines.push('', `G0 Z${fmt(safeZ + 10, 2)}`, 'M5 (Spindle off)', 'G0 X0 Y0', 'M30 (End program)');
    return lines.join('\n') + '\n';
}

/**
 * Generates a print-ready A4 PDF Exploded-View Assembly & BOM Report (HTML with @media print)
 * embedding a real WebGL snapshot of the exploded 3D model when available.
 */
export function generatePdfReportHTML(
  modelName: string,
  nesting: NestingResult,
  machining: MachiningSettings,
  lang: Language,
  options?: {
    explodedImageDataUrl?: string | null;
    slices?: ComputedSlice[];
    undercuts?: Record<string, { hasUndercut: boolean; needsDoubleSided: boolean }>;
  }
): string {
  const isAr = lang === 'ar';
  const slices = options?.slices ?? [];
  const undercuts = options?.undercuts ?? {};
  const avgSavings =
    slices.length > 0
      ? slices.reduce((s, it) => s + (it.hollowSavingsPct ?? 0), 0) / slices.length
      : 0;
  const rows: string[] = [];

  for (const sheet of nesting.sheets) {
    for (const p of sheet.placements) {
      const uc = undercuts[p.sliceId];
      const sl = slices.find((x) => x.id === p.sliceId);
      const poseLabel = sl?.flippedOnMachine
        ? isAr
          ? 'مقلوبة 180° ↻'
          : 'Flipped 180° ↻'
        : isAr
          ? 'عادي ↑'
          : 'Normal ↑';
      rows.push(`
        <tr>
          <td>#${p.sliceNumber}${p.tileLabel ?? ''}</td>
          <td>${p.thickness} mm</td>
          <td>${sheet.sheetNumber}</td>
          <td>${Math.round(p.placedWidth)} × ${Math.round(p.placedLength)} mm</td>
          <td>${p.dowels.length}${machining.mortiseEnabled ? ` + ${sl?.mortiseJoints?.length ?? 0}M` : ''}</td>
          <td>${(sl?.hollowSavingsPct ?? 0).toFixed(0)}%</td>
          <td>${poseLabel} · ${uc?.needsDoubleSided ? (isAr ? 'وجهين' : '2-Sided') : uc?.hasUndercut ? (isAr ? 'بروز' : 'Undercut') : (isAr ? 'وجه واحد' : '1-Sided')}</td>
        </tr>`);
    }
  }

  const snapshotBlock = options?.explodedImageDataUrl
    ? `<div class="hero-img-wrap">
         <img src="${options.explodedImageDataUrl}" alt="${modelName}" class="hero-img" />
         <div class="caption">${isAr ? 'منظور تفكيك الطبقات ثلاثي الأبعاد (Exploded View)' : '3D Exploded-View Assembly Snapshot'}</div>
       </div>`
    : '';

  return `<!doctype html>
<html lang="${isAr ? 'ar' : 'en'}" dir="${isAr ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <title>${isAr ? 'دليل التجميع المصور (PDF)' : 'Exploded Assembly PDF Report'} — ${modelName}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #141B24; margin: 24px auto; max-width: 900px; background: #fff; }
    .toolbar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
    .print-btn { background: #136355; color: #fff; border: 0; border-radius: 6px; padding: 8px 16px; font-weight: 600; cursor: pointer; }
    h1 { font-size: 22px; margin: 0 0 4px; color: #136355; }
    .meta { color: #4B5868; font-size: 12px; margin-bottom: 16px; }
    .hero-img-wrap { border: 1px solid #D9E0E7; border-radius: 8px; padding: 8px; margin-bottom: 16px; background: #EDF0F3; text-align: center; }
    .hero-img { max-width: 100%; max-height: 290px; object-fit: contain; border-radius: 4px; }
    .caption { font-size: 11px; color: #4B5868; margin-top: 6px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #D9E0E7; padding: 10px; border-radius: 6px; }
    .kpi-label { font-size: 10px; color: #667587; }
    .kpi-val { font-size: 16px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th, td { border-bottom: 1px solid #D9E0E7; padding: 6px 8px; text-align: ${isAr ? 'right' : 'left'}; font-variant-numeric: tabular-nums; }
    th { background: #F3F5F7; font-weight: 600; }
    @media print { .toolbar { display: none; } body { margin: 0; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="print-btn" onclick="window.print()">${isAr ? 'طباعة / حفظ كـ PDF' : 'Print / Save as PDF'}</button>
  </div>
  <h1>${isAr ? 'تقرير التجميع وخطة التشغيل (BOM)' : 'Exploded-View Assembly & BOM Report'} — ${modelName}</h1>
  <div class="meta">${isAr ? 'برنامج مقطع لتجهيز نماذج CNC' : "Maqta' Enterprise CNC Slicer"} · ${machining.mode.toUpperCase()} · ${isAr ? 'خلوص الصنفرة:' : 'Allowance:'} +${machining.allowanceMm}mm · ${isAr ? 'التعشيق:' : 'Joinery:'} ${machining.dowelType}/${machining.mortiseEnabled ? 'M&T' : 'Dowel'}</div>
  ${snapshotBlock}
  <div class="kpis">
    <div class="kpi"><div class="kpi-label">${isAr ? 'عدد الألواح' : 'Sheets'}</div><div class="kpi-val">${nesting.totalSheets}</div></div>
    <div class="kpi"><div class="kpi-label">${isAr ? 'أقل عرض × طول' : 'Min W × L'}</div><div class="kpi-val">${nesting.overallMinWidth} × ${nesting.overallMinLength} mm</div></div>
    <div class="kpi"><div class="kpi-label">${isAr ? 'الاستغلال / وفر التفريغ' : 'Yield / Hollow Saved'}</div><div class="kpi-val">${nesting.utilizationPct.toFixed(1)}% / ${avgSavings.toFixed(0)}%</div></div>
    <div class="kpi"><div class="kpi-label">${isAr ? 'مسار القص الكلي' : 'Total Cut'}</div><div class="kpi-val">${nesting.totalCutLengthM.toFixed(1)} m</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>${isAr ? 'الشريحة' : 'Slice'}</th>
        <th>${isAr ? 'التخانة' : 'Thick'}</th>
        <th>${isAr ? 'اللوح' : 'Sheet'}</th>
        <th>${isAr ? 'المقاس' : 'W × L'}</th>
        <th>${isAr ? 'التعشيق' : 'Joinery'}</th>
        <th>${isAr ? 'تفريغ' : 'Hollow'}</th>
        <th>${isAr ? '3-Axis' : '3-Axis'}</th>
      </tr>
    </thead>
    <tbody>${rows.join('')}</tbody>
  </table>
</body>
</html>`;
}

/**
 * Generates a printable Workshop Assembly Guide in HTML (opens cleanly in any browser).
 */
export function generateAssemblyGuideHTML(
  modelName: string,
  nesting: NestingResult,
  machining: MachiningSettings,
  lang: Language
): string {
  return generatePdfReportHTML(modelName, nesting, machining, lang);
}

export function triggerFileDownload(content: string | Blob, filename: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Bundles every sheet's DXF, SVG, G-Code, and the printable Assembly Guide into a single ZIP.
 */
export async function downloadAllAsZip(
  modelName: string,
  nesting: NestingResult,
  machining: MachiningSettings,
  lang: Language,
  extras?: {
    slices?: ComputedSlice[];
    axis?: SliceAxis;
    parts?: SegmentedPart[];
    undercuts?: Record<string, { hasUndercut: boolean; needsDoubleSided: boolean }>;
    explodedImageDataUrl?: string | null;
    packedMesh?: PackedMesh;
    targetSize?: Vec3;
    sliceGeometryMode?: SliceGeometryMode;
  }
): Promise<void> {
  const zip = new JSZip();
  const safeBase = modelName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_') || 'maqta_project';
  const dxfFolder = zip.folder('DXF');
  const svgFolder = zip.folder('SVG');
  const gcodeFolder = zip.folder('GCODE');

  for (const sheet of nesting.sheets) {
    const tag = `sheet_${String(sheet.sheetNumber).padStart(2, '0')}_${sheet.width}x${sheet.length}mm`;
    dxfFolder?.file(`${tag}.dxf`, generateDXF(sheet, machining));
    svgFolder?.file(`${tag}.svg`, generateSVG(sheet, machining));
    gcodeFolder?.file(
      `${tag}.${machining.mode === 'laser' ? 'gcode' : 'nc'}`,
      generateGCode(sheet, machining)
    );
  }

  // Solid Binary STLs for every enabled slice (true 3D carved slabs for 3-Axis CNC, or flat 2D extrusions for Laser!)
  const slices = extras?.slices ?? [];
  const axis = extras?.axis ?? 'Y';
  const parts = extras?.parts ?? [];
  const undercuts = extras?.undercuts ?? {};
  const use3DCarved =
    extras?.sliceGeometryMode === '3d_relief' &&
    Boolean(extras.packedMesh && extras.packedMesh.triangleCount > 0 && extras.targetSize);

  if (slices.length > 0) {
    const stlSliceFolder = zip.folder('STL_SLICES');
    for (const s of slices) {
      if (!s.enabled || s.contours.length === 0) continue;
      const flipForMachine = Boolean(s.flippedOnMachine);
      const stlBuf = use3DCarved
        ? export3DSlabToBinarySTL(extras!.packedMesh!, extras!.targetSize!, axis, slices, s.index, {
            modelName: safeBase,
            groundToZ0: machining.exportGroundToZ0,
            flipForMachine,
          })
        : exportSliceToBinarySTL(s, {
            modelName: safeBase,
            axis,
            groundToZ0: machining.exportGroundToZ0,
            includeDowels: machining.dowelsEnabled,
            dowelDepthMm: machining.dowelDepthMm,
            includeHollowing: (s.cavityContours?.length ?? 0) > 0,
            includeMortise: machining.mortiseEnabled,
          });
      const baseName = buildSliceStlFilename(safeBase, axis, s);
      const fileName = use3DCarved
        ? baseName.replace(/\.stl$/i, flipForMachine ? '_FLIP180_3D.stl' : '_3D.stl')
        : baseName;
      stlSliceFolder?.file(fileName, stlBuf);
    }
  }

  // Binary STLs for any segmented parts
  if (parts.length > 0) {
    const stlPartsFolder = zip.folder('STL_PARTS');
    for (const p of parts) {
      const stlBuf = exportPackedMeshToBinarySTL(
        p.mesh,
        p.name,
        machining.exportGroundToZ0
      );
      stlPartsFolder?.file(`${p.name}.stl`, stlBuf);
    }
  }

  // Structured CSV + TXT summary reports from the Technical Spec
  zip.file(
    'summary_report.csv',
    generateSummaryCSV(safeBase, axis, slices, parts, undercuts)
  );
  zip.file(
    'summary_report.txt',
    generateSummaryTXT(modelName, axis, slices, nesting, machining, parts, undercuts, lang)
  );

  zip.file(
    lang === 'ar' ? 'دليل_التجميع_المصور_PDF.html' : 'exploded_assembly_pdf_report.html',
    generatePdfReportHTML(modelName, nesting, machining, lang, {
      explodedImageDataUrl: extras?.explodedImageDataUrl,
      slices,
      undercuts,
    })
  );

  // Also include a lightweight JSON summary of slices
  const manifest = {
    project: modelName,
    axis,
    totalSheets: nesting.totalSheets,
    minWidthMm: nesting.overallMinWidth,
    minLengthMm: nesting.overallMinLength,
    utilizationPct: Number(nesting.utilizationPct.toFixed(1)),
    totalCutLengthM: Number(nesting.totalCutLengthM.toFixed(2)),
    machining,
    sheets: nesting.sheets.map((s) => ({
      sheetNumber: s.sheetNumber,
      widthMm: s.width,
      lengthMm: s.length,
      usedWidthMm: s.usedWidth,
      usedLengthMm: s.usedLength,
      pieces: s.placements.map((p: PlacedSlice) => ({
        slice: p.sliceNumber,
        tile: p.tileLabel || null,
        thicknessMm: p.thickness,
        widthMm: Math.round(p.placedWidth),
        lengthMm: Math.round(p.placedLength),
        rotationDeg: Number(p.rotationDeg.toFixed(1)),
      })),
    })),
  };
  zip.file('project_manifest.json', JSON.stringify(manifest, null, 2));

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerFileDownload(blob, `${safeBase}_CNC_Router_Package.zip`, 'application/zip');
}
