import * as THREE from 'three';
import type {
  ComputedSlice,
  Language,
  MachiningSettings,
  NestingResult,
  PackedMesh,
  SegmentedPart,
  SliceAxis,
} from '../types/slicer';

/**
 * Serializes a raw PackedMesh into a standards-compliant little-endian Binary STL ArrayBuffer.
 * When `groundToZ0` is true, rotates from Three.js Y-up -> CNC CAD Z-up (`(x, -z, y)`)
 * and shifts X/Y center to (0, 0) with bottom touching Z = 0.
 */
export function exportPackedMeshToBinarySTL(
  mesh: PackedMesh,
  headerLabel = "Maqta' CNC STL Export",
  groundToZ0 = true
): ArrayBuffer {
  const triCount = mesh.triangleCount;
  const buf = new ArrayBuffer(84 + triCount * 50);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  // 80-byte ASCII header
  const cleanHeader = headerLabel.slice(0, 79);
  for (let i = 0; i < cleanHeader.length; i++) {
    bytes[i] = cleanHeader.charCodeAt(i) & 0x7f;
  }
  view.setUint32(80, triCount, true);

  const pos = mesh.positions;
  const b = mesh.bounds;
  const cx = b.center.x;
  const cz = b.center.z;
  const minY = b.min.y;

  let off = 84;
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    let ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    let bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    let cxp = pos[o + 6], cyp = pos[o + 7], czp = pos[o + 8];

    if (groundToZ0) {
      // Three.js Y-up -> CAD Z-up (x, -z, y) centered on XY with bottom at Z=0
      const tax = ax - cx, tay = -(az - cz), taz = ay - minY;
      const tbx = bx - cx, tby = -(bz - cz), tbz = by - minY;
      const tcx = cxp - cx, tcy = -(czp - cz), tcz = cyp - minY;
      ax = tax; ay = tay; az = taz;
      bx = tbx; by = tby; bz = tbz;
      cxp = tcx; cyp = tcy; czp = tcz;
    }

    // Compute face normal
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cxp - ax, e2y = cyp - ay, e2z = czp - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-8) {
      nx /= nLen; ny /= nLen; nz /= nLen;
    } else {
      nx = 0; ny = 0; nz = 1;
    }

    view.setFloat32(off, nx, true); off += 4;
    view.setFloat32(off, ny, true); off += 4;
    view.setFloat32(off, nz, true); off += 4;

    view.setFloat32(off, ax, true); off += 4;
    view.setFloat32(off, ay, true); off += 4;
    view.setFloat32(off, az, true); off += 4;

    view.setFloat32(off, bx, true); off += 4;
    view.setFloat32(off, by, true); off += 4;
    view.setFloat32(off, bz, true); off += 4;

    view.setFloat32(off, cxp, true); off += 4;
    view.setFloat32(off, cyp, true); off += 4;
    view.setFloat32(off, czp, true); off += 4;

    view.setUint16(off, 0, true); off += 2;
  }

  return buf;
}

/**
 * Generates a solid, watertight Binary STL for an individual slice (flat at Z=0, centered at XY=0)
 * by extruding its exact outer contours & inner holes into top/bottom caps + vertical side walls.
 * Ready for direct import into ArtCAM, Aspire, PowerMill, or VCarve!
 */
export function exportSliceToBinarySTL(
  slice: ComputedSlice,
  options: {
    modelName?: string;
    axis?: SliceAxis;
    groundToZ0?: boolean;
    includeDowels?: boolean;
    dowelDepthMm?: number;
    includeHollowing?: boolean;
    includeMortise?: boolean;
  } = {}
): ArrayBuffer {
  const {
    modelName = 'Model',
    axis = 'Y',
    groundToZ0 = true,
    includeDowels = false,
    dowelDepthMm = slice.thickness,
    includeHollowing = true,
    includeMortise = true,
  } = options;

  const outers = slice.contours.filter((c) => !c.isHole && c.points.length >= 3);
  const holes = slice.contours.filter((c) => c.isHole && c.points.length >= 3);
  const cavities = includeHollowing && slice.cavityContours ? slice.cavityContours : [];
  const mortises = includeMortise && slice.mortiseJoints ? slice.mortiseJoints : [];
  const tris: number[] = [];

  const centerX = (slice.bbox.minX + slice.bbox.maxX) * 0.5;
  const centerY = (slice.bbox.minY + slice.bbox.maxY) * 0.5;
  const ox = groundToZ0 ? centerX : 0;
  const oy = groundToZ0 ? centerY : 0;
  const z0 = groundToZ0 ? 0 : slice.offsetStart;
  const z1 = z0 + slice.thickness;

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    tris.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  for (const outer of outers) {
    const outerPts = outer.points.map((p) => new THREE.Vector2(p.x - ox, p.y - oy));
    const holePaths: THREE.Vector2[][] = [];
    const holeMeta: Array<{ pts: THREE.Vector2[]; topR?: number; botR?: number; cx?: number; cy?: number }> = [];

    for (const h of holes) {
      const hp = h.points[0];
      if (
        hp.x >= outer.bbox.minX &&
        hp.x <= outer.bbox.maxX &&
        hp.y >= outer.bbox.minY &&
        hp.y <= outer.bbox.maxY
      ) {
        const pts = h.points.map((p) => new THREE.Vector2(p.x - ox, p.y - oy));
        holePaths.push(pts);
        holeMeta.push({ pts });
      }
    }

    // Bake Smart Hollowing cavities (with structural ribs preserved between bays)
    for (const cav of cavities) {
      if (cav.points.length < 3) continue;
      const cp = cav.points[0];
      if (
        cp.x >= outer.bbox.minX &&
        cp.x <= outer.bbox.maxX &&
        cp.y >= outer.bbox.minY &&
        cp.y <= outer.bbox.maxY
      ) {
        const pts = cav.points.map((p) => new THREE.Vector2(p.x - ox, p.y - oy));
        holePaths.push(pts);
        holeMeta.push({ pts });
      }
    }

    // Add cylindrical or conical alignment dowel holes directly into the solid caps
    if (includeDowels && slice.dowels.length > 0 && dowelDepthMm >= slice.thickness * 0.5) {
      for (const d of slice.dowels) {
        if (
          d.x >= outer.bbox.minX &&
          d.x <= outer.bbox.maxX &&
          d.y >= outer.bbox.minY &&
          d.y <= outer.bbox.maxY
        ) {
          const effDia = d.effectiveDiameter ?? d.diameter;
          const topR = effDia * 0.5;
          const botR = d.tapered ? topR * 0.82 : topR;
          const ring: THREE.Vector2[] = [];
          const segs = 12;
          // CW winding for hole
          for (let i = segs - 1; i >= 0; i--) {
            const ang = (i / segs) * Math.PI * 2;
            ring.push(new THREE.Vector2(d.x - ox + Math.cos(ang) * topR, d.y - oy + Math.sin(ang) * topR));
          }
          holePaths.push(ring);
          holeMeta.push({ pts: ring, topR, botR, cx: d.x - ox, cy: d.y - oy });
        }
      }
    }

    // Bake rectangular Mortise & Tenon pockets (through-slot when deep enough)
    for (const m of mortises) {
      if (
        m.x >= outer.bbox.minX &&
        m.x <= outer.bbox.maxX &&
        m.y >= outer.bbox.minY &&
        m.y <= outer.bbox.maxY
      ) {
        const rad = (m.angleDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const hw = m.length * 0.5;
        const hh = m.width * 0.5;
        const corners: Array<[number, number]> = [
          [-hw, -hh],
          [-hw, hh],
          [hw, hh],
          [hw, -hh],
        ];
        // CW winding for hole
        const rect = corners.map(
          ([lx, ly]) =>
            new THREE.Vector2(
              m.x - ox + lx * cos - ly * sin,
              m.y - oy + lx * sin + ly * cos
            )
        );
        holePaths.push(rect);
        holeMeta.push({ pts: rect });
      }
    }

    // Top & bottom caps via ear-clipping triangulation
    const allVerts: THREE.Vector2[] = [...outerPts];
    for (const hp of holePaths) allVerts.push(...hp);

    try {
      const faces = THREE.ShapeUtils.triangulateShape(outerPts, holePaths);
      for (const [i0, i1, i2] of faces) {
        const p0 = allVerts[i0];
        const p1 = allVerts[i1];
        const p2 = allVerts[i2];
        // Top cap (+Z)
        pushTri(p0.x, p0.y, z1, p1.x, p1.y, z1, p2.x, p2.y, z1);
        // Bottom cap (-Z)
        pushTri(p0.x, p0.y, z0, p2.x, p2.y, z0, p1.x, p1.y, z0);
      }
    } catch {
      // Skip degenerate cap safely while keeping walls
    }

    // Outer vertical wall
    for (let i = 0; i < outerPts.length; i++) {
      const a = outerPts[i];
      const b = outerPts[(i + 1) % outerPts.length];
      pushTri(a.x, a.y, z0, b.x, b.y, z0, b.x, b.y, z1);
      pushTri(a.x, a.y, z0, b.x, b.y, z1, a.x, a.y, z1);
    }

    // Inner hole/cavity/dowel/mortise side walls (supports conical taper on dowels)
    for (const hm of holeMeta) {
      const lp = hm.pts;
      for (let i = 0; i < lp.length; i++) {
        const aTop = lp[i];
        const bTop = lp[(i + 1) % lp.length];
        let aBot = aTop;
        let bBot = bTop;
        if (hm.topR && hm.botR && hm.botR < hm.topR && hm.cx !== undefined && hm.cy !== undefined) {
          const scale = hm.botR / hm.topR;
          aBot = new THREE.Vector2(hm.cx + (aTop.x - hm.cx) * scale, hm.cy + (aTop.y - hm.cy) * scale);
          bBot = new THREE.Vector2(hm.cx + (bTop.x - hm.cx) * scale, hm.cy + (bTop.y - hm.cy) * scale);
        }
        pushTri(aBot.x, aBot.y, z0, bTop.x, bTop.y, z1, bBot.x, bBot.y, z0);
        pushTri(aBot.x, aBot.y, z0, aTop.x, aTop.y, z1, bTop.x, bTop.y, z1);
      }
    }
  }

  const positions = new Float32Array(tris);
  const label = `${modelName}_${axis}_${Math.round(slice.thickness)}mm_slice_${String(slice.number).padStart(2, '0')}`;
  return exportPackedMeshToBinarySTL(
    {
      positions,
      triangleCount: positions.length / 9,
      bounds: {
        min: { x: -slice.bbox.width * 0.5, y: -slice.bbox.height * 0.5, z: z0 },
        max: { x: slice.bbox.width * 0.5, y: slice.bbox.height * 0.5, z: z1 },
        size: { x: slice.bbox.width, y: slice.bbox.height, z: slice.thickness },
        center: { x: 0, y: 0, z: (z0 + z1) * 0.5 },
      },
    },
    label,
    false // already in CNC Z-up with base at Z=0!
  );
}

/**
 * Generates clean filename matching the Technical Spec:
 * e.g. `Model_Y_50mm_slice_01.stl`
 */
export function buildSliceStlFilename(
  modelName: string,
  axis: SliceAxis,
  slice: ComputedSlice
): string {
  const safeBase = modelName.replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_') || 'Model';
  return `${safeBase}_${axis}_${Math.round(slice.thickness)}mm_slice_${String(slice.number).padStart(2, '0')}.stl`;
}

/**
 * Generates a structured CSV Summary Report covering all slices and segmented parts.
 */
export function generateSummaryCSV(
  modelName: string,
  axis: SliceAxis,
  slices: ComputedSlice[],
  parts: SegmentedPart[] = [],
  undercuts: Record<string, { hasUndercut: boolean; needsDoubleSided: boolean }> = {}
): string {
  const rows: string[] = [
    'Order,Type,FileName,Width_mm,Length_mm,Height_or_Thickness_mm,Dowels,MortiseJoints,HollowSavings_Pct,Allowance_mm,ToolRadiusWarnings,Undercut_3Axis,DoubleSided_Required,Machine_Pose',
  ];

  slices
    .filter((s) => s.enabled)
    .forEach((s, idx) => {
      const uc = undercuts[s.id];
      const fname = buildSliceStlFilename(modelName, axis, s);
      const poseTag = s.flippedOnMachine ? 'FLIP_180' : 'NORMAL';
      rows.push(
        [
          idx + 1,
          'Slice',
          `"${fname}"`,
          s.minRect.width.toFixed(1),
          s.minRect.length.toFixed(1),
          s.thickness.toFixed(1),
          s.dowels.length,
          s.mortiseJoints?.length ?? 0,
          (s.hollowSavingsPct ?? 0).toFixed(1),
          (s.allowanceAppliedMm ?? 0).toFixed(2),
          s.toolRadiusWarnings?.length ?? 0,
          uc?.hasUndercut ? 'YES' : 'NO',
          uc?.needsDoubleSided ? 'YES' : 'NO',
          poseTag,
        ].join(',')
      );
    });

  parts.forEach((p, idx) => {
    const b = p.mesh.bounds.size;
    rows.push(
      [
        idx + 1,
        'Part',
        `"${p.name}.stl"`,
        b.x.toFixed(1),
        b.z.toFixed(1),
        b.y.toFixed(1),
        p.hasPeg ? 1 : 0,
        p.keyType === 'square' ? 1 : 0,
        '0.0',
        '0.00',
        0,
        'CHECK',
        'NO',
      ].join(',')
    );
  });

  return rows.join('\n') + '\n';
}

/**
 * Generates a readable TXT Workshop Summary Report (Arabic or English).
 */
export function generateSummaryTXT(
  modelName: string,
  axis: SliceAxis,
  slices: ComputedSlice[],
  nesting: NestingResult,
  machining: MachiningSettings,
  parts: SegmentedPart[] = [],
  undercuts: Record<string, { hasUndercut: boolean; needsDoubleSided: boolean }> = {},
  lang: Language = 'ar'
): string {
  const isAr = lang === 'ar';
  const enabledSlices = slices.filter((s) => s.enabled);
  const avgSavings =
    enabledSlices.length > 0
      ? enabledSlices.reduce((sum, s) => sum + (s.hollowSavingsPct ?? 0), 0) / enabledSlices.length
      : 0;
  const lines: string[] = [
    isAr
      ? `تقرير تجهيز وتقطيع CNC الاحترافي — ${modelName}`
      : `Enterprise CNC Router 3-Axis Slicing Summary — ${modelName}`,
    '====================================================',
    isAr
      ? `محور التقطيع: ${axis} | إجمالي الشرائح: ${enabledSlices.length} | إجمالي الألواح: ${nesting.totalSheets}`
      : `Slice Axis: ${axis} | Enabled Slices: ${enabledSlices.length} | Total Sheets: ${nesting.totalSheets}`,
    isAr
      ? `أقل عرض × طول مطلوبين: ${nesting.overallMinWidth} × ${nesting.overallMinLength} مم | نسبة الاستغلال: ${nesting.utilizationPct.toFixed(1)}%`
      : `Min Width × Length: ${nesting.overallMinWidth} × ${nesting.overallMinLength} mm | Utilization: ${nesting.utilizationPct.toFixed(1)}%`,
    isAr
      ? `خلوص الصنفرة والتشغيل (Allowance): +${machining.allowanceMm.toFixed(1)} مم | إطار القلب للوجهين: ${machining.doubleSidedFrameEnabled ? 'مفعّل' : 'معطل'}`
      : `Sanding/Machining Allowance: +${machining.allowanceMm.toFixed(1)} mm | Double-Sided Flip Frame: ${machining.doubleSidedFrameEnabled ? 'ON' : 'OFF'}`,
    isAr
      ? `ثقوب المحاذاة (${machining.dowelType === 'conical' ? 'مخروطية' : 'أسطوانية'}): ${machining.dowelsEnabled ? `D=${machining.dowelDiameterMm}mm (+${machining.dowelToleranceMm}mm), Depth=${machining.dowelDepthMm}mm` : 'معطلة'}`
      : `Dowels (${machining.dowelType}): ${machining.dowelsEnabled ? `D=${machining.dowelDiameterMm}mm (+${machining.dowelToleranceMm}mm), Depth=${machining.dowelDepthMm}mm` : 'OFF'}`,
    isAr
      ? `تعشيق لسان ومجرى: ${machining.mortiseEnabled ? `${machining.mortiseWidthMm}×${machining.mortiseLengthMm}×${machining.mortiseDepthMm}mm (+${machining.mortiseToleranceMm}mm)` : 'معطل'} | متوسط وفر التفريغ: ${avgSavings.toFixed(1)}%`
      : `Mortise & Tenon: ${machining.mortiseEnabled ? `${machining.mortiseWidthMm}×${machining.mortiseLengthMm}×${machining.mortiseDepthMm}mm (+${machining.mortiseToleranceMm}mm)` : 'OFF'} | Avg Hollow Savings: ${avgSavings.toFixed(1)}%`,
    '',
    isAr ? '--- قائمة الشرائح (Slices) ---' : '--- Slices List ---',
  ];

  enabledSlices.forEach((s) => {
    const uc = undercuts[s.id];
    const flipFlag = s.flippedOnMachine
      ? isAr
        ? ' [مقلوبة 180° على الماكينة — اقلبها عند اللصق]'
        : ' [FLIP 180° on CNC — flip back when gluing]'
      : '';
    const flag = uc?.needsDoubleSided
      ? isAr
        ? ' [يحتاج وجهين Double-sided]'
        : ' [Double-sided Required]'
      : uc?.hasUndercut
        ? isAr
          ? ' [زاوية سالبة/بروز]'
          : ' [Undercut Warning]'
        : '';
    const hollowStr = (s.hollowSavingsPct ?? 0) > 0 ? ` | Hollow: ${(s.hollowSavingsPct ?? 0).toFixed(0)}%` : '';
    const radiusWarn = (s.toolRadiusWarnings?.length ?? 0) > 0 ? ` | Corners: ${s.toolRadiusWarnings?.length}` : '';
    lines.push(
      `#${String(s.number).padStart(2, '0')} | ${buildSliceStlFilename(modelName, axis, s)} | ${s.minRect.width.toFixed(0)} × ${s.minRect.length.toFixed(0)} × ${s.thickness.toFixed(0)} mm | Dowels: ${s.dowels.length} | Mortise: ${s.mortiseJoints?.length ?? 0}${hollowStr}${radiusWarn}${flipFlag}${flag}`
    );
  });

  if (parts.length > 0) {
    lines.push('', isAr ? '--- الأجزاء المقسمة (Segmented Parts) ---' : '--- Segmented Parts ---');
    parts.forEach((p, idx) => {
      const sz = p.mesh.bounds.size;
      lines.push(
        `P${String(idx + 1).padStart(2, '0')} | ${p.name}.stl | ${sz.x.toFixed(0)} × ${sz.z.toFixed(0)} × ${sz.y.toFixed(0)} mm | ${p.mesh.triangleCount.toLocaleString()} tris${p.hasPeg ? ` [Key: ${p.keyType ?? 'round'}]` : ''}${p.cutMode === 'spline' ? ' [Spline]' : ''}`
      );
    });
  }

  return lines.join('\n') + '\n';
}
