import type {
  BoundingBox2D,
  ComputedSlice,
  Contour2D,
  DowelHole,
  NestingResult,
  NestingSettings,
  NestingSheet,
  PlacedSlice,
  Vec2,
} from '../types/slicer';
import { computeBBox2D, mergeBBoxes, polygonPerimeter, signedPolygonArea } from './slicingEngine';

function rotatePoint(p: Vec2, cx: number, cy: number, rad: number): Vec2 {
  const dx = p.x - cx;
  const dy = p.y - cy;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

function transformContours(
  contours: Contour2D[],
  center: Vec2,
  angleDeg: number,
  targetMinX: number,
  targetMinY: number
): { contours: Contour2D[]; bbox: BoundingBox2D; originShiftX: number; originShiftY: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const rotatedLists = contours.map((c) =>
    c.points.map((p) => rotatePoint(p, center.x, center.y, rad))
  );
  const allPts: Vec2[] = [];
  for (const lst of rotatedLists) {
    for (const p of lst) allPts.push(p);
  }
  const rotBox = computeBBox2D(allPts);
  const shiftX = targetMinX - rotBox.minX;
  const shiftY = targetMinY - rotBox.minY;

  const out: Contour2D[] = contours.map((c, idx) => {
    const pts = rotatedLists[idx].map((p) => ({ x: p.x + shiftX, y: p.y + shiftY }));
    const bb = computeBBox2D(pts);
    return {
      ...c,
      points: pts,
      bbox: bb,
      perimeter: polygonPerimeter(pts),
      signedArea: signedPolygonArea(pts),
      area: Math.abs(signedPolygonArea(pts)),
    };
  });

  return {
    contours: out,
    bbox: mergeBBoxes(out.map((c) => c.bbox)),
    originShiftX: shiftX,
    originShiftY: shiftY,
  };
}

function transformDowels(
  dowels: DowelHole[],
  center: Vec2,
  angleDeg: number,
  shiftX: number,
  shiftY: number
): DowelHole[] {
  const rad = (angleDeg * Math.PI) / 180;
  return dowels.map((d) => {
    const rp = rotatePoint({ x: d.x, y: d.y }, center.x, center.y, rad);
    return { ...d, x: rp.x + shiftX, y: rp.y + shiftY };
  });
}

/**
 * Splits a polygon contour array into rectangular grid tiles (Sutherland-Hodgman clip)
 * when a slice exceeds the working CNC/laser sheet size!
 */
function clipPolygonToRect(poly: Vec2[], rect: BoundingBox2D): Vec2[] {
  const clipEdge = (
    pts: Vec2[],
    inside: (p: Vec2) => boolean,
    intersect: (a: Vec2, b: Vec2) => Vec2
  ): Vec2[] => {
    const out: Vec2[] = [];
    if (pts.length === 0) return out;
    let prev = pts[pts.length - 1];
    let prevIn = inside(prev);
    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      const currIn = inside(curr);
      if (currIn) {
        if (!prevIn) out.push(intersect(prev, curr));
        out.push(curr);
      } else if (prevIn) {
        out.push(intersect(prev, curr));
      }
      prev = curr;
      prevIn = currIn;
    }
    return out;
  };

  let pts = poly;
  pts = clipEdge(
    pts,
    (p) => p.x >= rect.minX,
    (a, b) => {
      const t = (rect.minX - a.x) / (b.x - a.x || 1e-9);
      return { x: rect.minX, y: a.y + t * (b.y - a.y) };
    }
  );
  pts = clipEdge(
    pts,
    (p) => p.x <= rect.maxX,
    (a, b) => {
      const t = (rect.maxX - a.x) / (b.x - a.x || 1e-9);
      return { x: rect.maxX, y: a.y + t * (b.y - a.y) };
    }
  );
  pts = clipEdge(
    pts,
    (p) => p.y >= rect.minY,
    (a, b) => {
      const t = (rect.minY - a.y) / (b.y - a.y || 1e-9);
      return { x: a.x + t * (b.x - a.x), y: rect.minY };
    }
  );
  pts = clipEdge(
    pts,
    (p) => p.y <= rect.maxY,
    (a, b) => {
      const t = (rect.maxY - a.y) / (b.y - a.y || 1e-9);
      return { x: a.x + t * (b.x - a.x), y: rect.maxY };
    }
  );
  return pts;
}

interface NestItem {
  slice: ComputedSlice;
  tileLabel?: string;
  contours: Contour2D[];
  dowels: DowelHole[];
  width: number;
  length: number;
  rotationDeg: number;
  oversized: boolean;
  center: Vec2;
  area: number;
  clipRect?: BoundingBox2D;
}

/**
 * Prepares normalized (and optionally rotated / tiled) items for 2D sheet nesting.
 */
function prepareNestItems(
  slices: ComputedSlice[],
  settings: NestingSettings
): { items: NestItem[]; tiledCount: number } {
  const usableW = Math.max(40, settings.sheetWidth - settings.marginMm * 2);
  const usableL = Math.max(40, settings.sheetLength - settings.marginMm * 2);
  const items: NestItem[] = [];
  let tiledCount = 0;

  for (const slice of slices) {
    if (!slice.enabled || slice.contours.length === 0) continue;

    // Pick orientation that minimizes width & length if autoRotate is on
    let chosenAngle = 0;
    const origCenter: Vec2 = {
      x: (slice.bbox.minX + slice.bbox.maxX) * 0.5,
      y: (slice.bbox.minY + slice.bbox.maxY) * 0.5,
    };

    const sliceContours: Contour2D[] = slice.cavityContours?.length
      ? [...slice.contours, ...slice.cavityContours]
      : slice.contours;

    if (settings.autoRotate) {
      const opt = slice.minRect.angleDeg;
      // Rotate so shorter side aligns with X (sheetWidth) if sheetWidth <= sheetLength
      const testOpt = transformContours(sliceContours, origCenter, opt, 0, 0);
      const wantWidthOnX = usableW <= usableL;
      const optW = testOpt.bbox.width;
      const optL = testOpt.bbox.height;
      if (wantWidthOnX ? optW > optL : optW < optL) {
        chosenAngle = opt + 90;
      } else {
        chosenAngle = opt;
      }
    }

    let prepared = transformContours(sliceContours, origCenter, chosenAngle, 0, 0);
    // Also test 90° flip if direct didn't fit
    let fitDirect = prepared.bbox.width <= usableW && prepared.bbox.height <= usableL;
    if (!fitDirect && settings.autoRotate) {
      const flipped = transformContours(sliceContours, origCenter, chosenAngle + 90, 0, 0);
      if (flipped.bbox.width <= usableW && flipped.bbox.height <= usableL) {
        chosenAngle += 90;
        prepared = flipped;
        fitDirect = true;
      }
    }

    const dowelsTransformed = transformDowels(
      slice.dowels,
      origCenter,
      chosenAngle,
      prepared.originShiftX,
      prepared.originShiftY
    );

    if (!fitDirect && settings.enableTiling) {
      const cols = Math.max(1, Math.ceil(prepared.bbox.width / usableW));
      const rows = Math.max(1, Math.ceil(prepared.bbox.height / usableL));
      const tileW = prepared.bbox.width / cols;
      const tileH = prepared.bbox.height / rows;
      let tileIdx = 0;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const clip: BoundingBox2D = {
            minX: c * tileW,
            minY: r * tileH,
            maxX: (c + 1) * tileW,
            maxY: (r + 1) * tileH,
            width: tileW,
            height: tileH,
          };
          const clippedContours: Contour2D[] = [];
          for (const cnt of prepared.contours) {
            const cpts = clipPolygonToRect(cnt.points, clip);
            if (cpts.length >= 3) {
              const area = Math.abs(signedPolygonArea(cpts));
              if (area > 25) {
                clippedContours.push({
                  ...cnt,
                  points: cpts.map((p) => ({ x: p.x - clip.minX, y: p.y - clip.minY })),
                  bbox: computeBBox2D(cpts.map((p) => ({ x: p.x - clip.minX, y: p.y - clip.minY }))),
                  area,
                  signedArea: signedPolygonArea(cpts),
                  perimeter: polygonPerimeter(cpts),
                });
              }
            }
          }
          if (clippedContours.length > 0) {
            const tileDowels = dowelsTransformed
              .filter((d) => d.x >= clip.minX && d.x <= clip.maxX && d.y >= clip.minY && d.y <= clip.maxY)
              .map((d) => ({ ...d, x: d.x - clip.minX, y: d.y - clip.minY }));
            const bb = mergeBBoxes(clippedContours.map((ct) => ct.bbox));
            // Shift tile contours cleanly to start at 0,0
            const normalizedContours = clippedContours.map((ct) => ({
              ...ct,
              points: ct.points.map((p) => ({ x: p.x - bb.minX, y: p.y - bb.minY })),
              bbox: {
                minX: ct.bbox.minX - bb.minX,
                minY: ct.bbox.minY - bb.minY,
                maxX: ct.bbox.maxX - bb.minX,
                maxY: ct.bbox.maxY - bb.minY,
                width: ct.bbox.width,
                height: ct.bbox.height,
              },
            }));
            const label = String.fromCharCode(65 + (tileIdx % 26)) + (tileIdx >= 26 ? Math.floor(tileIdx / 26) : '');
            items.push({
              slice,
              tileLabel: label,
              contours: normalizedContours,
              dowels: tileDowels.map((d) => ({ ...d, x: d.x - bb.minX, y: d.y - bb.minY })),
              width: bb.width,
              length: bb.height,
              rotationDeg: chosenAngle,
              oversized: bb.width > usableW || bb.height > usableL,
              center: origCenter,
              area: bb.width * bb.height,
              clipRect: clip,
            });
            tileIdx++;
          }
        }
      }
      if (tileIdx > 1) tiledCount++;
    } else {
      items.push({
        slice,
        contours: prepared.contours,
        dowels: dowelsTransformed,
        width: prepared.bbox.width,
        length: prepared.bbox.height,
        rotationDeg: chosenAngle,
        oversized: !fitDirect,
        center: origCenter,
        area: slice.netArea,
      });
    }
  }

  // Sort tallest first (classic Shelf FFDH heuristic gives great density and clean rows)
  items.sort((a, b) => b.length - a.length || b.width - a.width);
  return { items, tiledCount };
}

interface ShelfState {
  y: number;
  xCursor: number;
  height: number;
}

interface SheetBuilder {
  placements: PlacedSlice[];
  shelves: ShelfState[];
  usedWidth: number;
  usedLength: number;
  usedArea: number;
  totalCutPerimeter: number;
  hasOversized: boolean;
}

/**
 * Packs prepared slices onto sheets using Shelf First-Fit Decreasing Height (FFDH)
 * with exact kerf/spacing and border margin handling.
 */
export function nestSlicesOnSheets(
  slices: ComputedSlice[],
  settings: NestingSettings
): NestingResult {
  const { sheetWidth, sheetLength, marginMm, spacingMm } = settings;
  const maxX = sheetWidth - marginMm;
  const maxY = sheetLength - marginMm;

  const { items, tiledCount } = prepareNestItems(slices, settings);
  const builders: SheetBuilder[] = [];

  const createSheet = (): SheetBuilder => ({
    placements: [],
    shelves: [],
    usedWidth: 0,
    usedLength: 0,
    usedArea: 0,
    totalCutPerimeter: 0,
    hasOversized: false,
  });

  const placeItemOnSheet = (
    sheet: SheetBuilder,
    item: NestItem,
    px: number,
    py: number
  ) => {
    const shiftedContours: Contour2D[] = item.contours.map((c) => ({
      ...c,
      points: c.points.map((p) => ({ x: p.x + px, y: p.y + py })),
      bbox: {
        minX: c.bbox.minX + px,
        minY: c.bbox.minY + py,
        maxX: c.bbox.maxX + px,
        maxY: c.bbox.maxY + py,
        width: c.bbox.width,
        height: c.bbox.height,
      },
    }));
    const shiftedDowels: DowelHole[] = item.dowels.map((d) => ({
      ...d,
      x: d.x + px,
      y: d.y + py,
    }));

    const perim = shiftedContours.reduce((acc, c) => acc + c.perimeter, 0);
    const outerArea = shiftedContours
      .filter((c) => !c.isHole)
      .reduce((acc, c) => acc + c.area, 0);
    const holeArea = shiftedContours
      .filter((c) => c.isHole)
      .reduce((acc, c) => acc + c.area, 0);

    sheet.placements.push({
      sliceId: item.slice.id,
      sliceNumber: item.slice.number,
      tileLabel: item.tileLabel,
      thickness: item.slice.thickness,
      x: px,
      y: py,
      placedWidth: item.width,
      placedLength: item.length,
      rotationDeg: item.rotationDeg,
      contours: shiftedContours,
      dowels: shiftedDowels,
      originalCenter: item.center,
      oversized: item.oversized,
      clipRect: item.clipRect,
    });
    sheet.usedWidth = Math.max(sheet.usedWidth, px + item.width + marginMm);
    sheet.usedLength = Math.max(sheet.usedLength, py + item.length + marginMm);
    sheet.usedArea += Math.max(0, outerArea - holeArea);
    sheet.totalCutPerimeter += perim;
    if (item.oversized) sheet.hasOversized = true;
  };

  for (const item of items) {
    if (item.oversized) {
      // Dedicated sheet for oversized warning inspection so nothing overlaps
      const solo = createSheet();
      placeItemOnSheet(solo, item, marginMm, marginMm);
      solo.shelves.push({ y: marginMm, xCursor: marginMm + item.width + spacingMm, height: item.length });
      builders.push(solo);
      continue;
    }

    let placed = false;
    for (const sheet of builders) {
      if (sheet.hasOversized) continue;
      // Try existing shelves
      for (const shelf of sheet.shelves) {
        if (item.length <= shelf.height && shelf.xCursor + item.width <= maxX) {
          placeItemOnSheet(sheet, item, shelf.xCursor, shelf.y);
          shelf.xCursor += item.width + spacingMm;
          placed = true;
          break;
        }
      }
      if (placed) break;

      // Try creating a new shelf on this sheet
      const nextShelfY =
        sheet.shelves.length === 0
          ? marginMm
          : sheet.shelves[sheet.shelves.length - 1].y +
            sheet.shelves[sheet.shelves.length - 1].height +
            spacingMm;

      if (nextShelfY + item.length <= maxY && marginMm + item.width <= maxX) {
        placeItemOnSheet(sheet, item, marginMm, nextShelfY);
        sheet.shelves.push({
          y: nextShelfY,
          xCursor: marginMm + item.width + spacingMm,
          height: item.length,
        });
        placed = true;
        break;
      }
    }

    if (!placed) {
      const fresh = createSheet();
      placeItemOnSheet(fresh, item, marginMm, marginMm);
      fresh.shelves.push({
        y: marginMm,
        xCursor: marginMm + item.width + spacingMm,
        height: item.length,
      });
      builders.push(fresh);
    }
  }

  const sheetArea = Math.max(sheetWidth * sheetLength, 1);
  const sheets: NestingSheet[] = builders.map((b, idx) => ({
    sheetIndex: idx,
    sheetNumber: idx + 1,
    width: sheetWidth,
    length: sheetLength,
    usedWidth: Math.min(sheetWidth, Math.ceil(b.usedWidth)),
    usedLength: Math.min(sheetLength, Math.ceil(b.usedLength)),
    placements: b.placements,
    usedArea: b.usedArea,
    utilizationPct: Math.min(100, (b.usedArea / sheetArea) * 100),
    totalCutPerimeter: b.totalCutPerimeter,
    hasOversized: b.hasOversized,
  }));

  let overallMinWidth = 0;
  let overallMinLength = 0;
  for (const s of slices) {
    if (!s.enabled) continue;
    if (s.minRect.width > overallMinWidth) overallMinWidth = s.minRect.width;
    if (s.minRect.length > overallMinLength) overallMinLength = s.minRect.length;
  }

  const totalNetAreaMm2 = sheets.reduce((sum, sh) => sum + sh.usedArea, 0);
  const totalSheetAreaMm2 = sheets.length * sheetArea;
  const utilizationPct = totalSheetAreaMm2 > 0 ? Math.min(100, (totalNetAreaMm2 / totalSheetAreaMm2) * 100) : 0;
  const maxUsedSheetWidth = sheets.reduce((m, sh) => Math.max(m, sh.usedWidth), 0);
  const maxUsedSheetLength = sheets.reduce((m, sh) => Math.max(m, sh.usedLength), 0);
  const totalCutLengthM = sheets.reduce((sum, sh) => sum + sh.totalCutPerimeter, 0) / 1000;
  const oversizedCount = items.filter((it) => it.oversized).length;

  return {
    sheets,
    totalSheets: sheets.length,
    overallMinWidth: Math.ceil(overallMinWidth),
    overallMinLength: Math.ceil(overallMinLength),
    maxUsedSheetWidth,
    maxUsedSheetLength,
    utilizationPct,
    wastePct: Math.max(0, 100 - utilizationPct),
    totalNetAreaM2: totalNetAreaMm2 / 1_000_000,
    totalSheetAreaM2: totalSheetAreaMm2 / 1_000_000,
    totalCutLengthM,
    oversizedCount,
    tiledCount,
  };
}
