export type SliceAxis = 'X' | 'Y' | 'Z';
export type Unit = 'mm' | 'cm' | 'in';
export type Language = 'ar' | 'en';
export type AppStage = 'model' | 'method' | 'nesting' | 'export';
export type ProcessMethod = 'slices' | 'parts';
export type StudioToolId = 'upload' | 'prep' | 'slicing' | 'thermal' | 'slices_table';
export type AppTab = AppStage;
export type ViewMode3D = 'sliced' | 'solid' | 'hybrid' | 'wireframe';
export type LastSlicePolicy = 'keep' | 'merge';
export type DowelType = 'cylindrical' | 'conical';
export type KeyShapeType = 'none' | 'round' | 'square';
export type CutSurfaceMode = 'plane' | 'spline';
export type MachineMode = 'cnc' | 'laser';
export type SliceGeometryMode = '3d_relief' | '2d_profile';
export type SliceMachineFlipMode = 'auto' | 'normal' | 'flipped';
export type SmoothingLevel = 'off' | 'light' | 'medium' | 'high';
export type ExportFormat = 'dxf' | 'svg' | 'gcode';

export type BuiltinModelId = 'ramadan_train' | 'vase' | 'crescent_lantern' | 'arch_monument';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Triangle {
  a: Vec3;
  b: Vec3;
  c: Vec3;
}

export interface PackedMeshBounds {
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
}

/**
 * Compact flat Float32Array mesh (`triangleCount * 9` floats: ax,ay,az, bx,by,bz, cx,cy,cz).
 * Keeps a 200 MB STL (~4M triangles) around ~144 MB instead of ~1.6 GB of JS objects!
 */
export interface PackedMesh {
  positions: Float32Array;
  triangleCount: number;
  bounds: PackedMeshBounds;
  fileSizeBytes?: number;
  format?: 'binary' | 'ascii' | 'procedural';
}

export interface MeshQualityReport {
  triangleCount: number;
  uniqueVertices: number;
  degenerateTriangles: number;
  duplicateTriangles: number;
  isolatedVertices: number;
  openEdges: number;
  nonManifoldEdges: number;
  selfIntersectionSuspects: number;
  componentCount: number;
  isWatertight: boolean;
  isManifold: boolean;
  invertedNormals: boolean;
  signedVolume: number;
  sampledForSpeed: boolean;
}

export interface SegmentedPart {
  id: string;
  name: string;
  mesh: PackedMesh;
  colorHex: string;
  hasPeg: boolean;
  keyType?: KeyShapeType;
  cutMode?: CutSurfaceMode;
  visible: boolean;
}

export interface SliceVectorSettings {
  mode: 'axis' | 'custom';
  tiltADeg: number;
  tiltBDeg: number;
}

export interface HollowingSettings {
  enabled: boolean;
  wallThicknessMm: number;
  ribSpacingMm: number;
  ribThicknessMm: number;
}

export interface MortiseJoint {
  x: number;
  y: number;
  width: number;
  length: number;
  angleDeg: number;
  depthMm: number;
}

export interface ToolRadiusWarning {
  x: number;
  y: number;
  radiusMm: number;
  angleDeg: number;
}

export interface DoubleSidedFrame {
  outerRect: BoundingBox2D;
  flipDowels: DowelHole[];
}

export interface OrientationRecommendation {
  rotXDeg: number;
  rotYDeg: number;
  beforeUndercutPct: number;
  afterUndercutPct: number;
  improvementPct: number;
}

export interface UploadProgressInfo {
  fileName: string;
  stage: 'reading' | 'indexing' | 'done';
  percent: number;
  trianglesParsed: number;
  bytesRead: number;
  totalBytes: number;
}

export interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface MinAreaRect {
  width: number;   // shorter side (minimum width)
  length: number;  // longer side (minimum length)
  angleDeg: number; // rotation to align with axes
  area: number;
  center: Vec2;
}

export interface Contour2D {
  points: Vec2[];
  isHole: boolean;
  area: number;       // positive magnitude in mm²
  signedArea: number; // sign indicates winding
  perimeter: number;  // mm
  bbox: BoundingBox2D;
  depth: number;      // nesting depth (0 outer, 1 hole, 2 island...)
}

export interface DowelHole {
  x: number;
  y: number;
  diameter: number;
  tapered?: boolean;
  effectiveDiameter?: number;
}

export interface SlicePlanItem {
  id: string;
  index: number;      // 0-based order
  thickness: number;  // mm — individually editable per slice!
  enabled: boolean;
  label?: string;
  flipMode?: SliceMachineFlipMode; // 'auto' follows Smart Flip, or manual 'normal' / 'flipped'
}

export interface ComputedSlice {
  id: string;
  index: number;          // 0-based
  number: number;         // 1-based display number
  thickness: number;      // mm
  enabled: boolean;
  offsetStart: number;    // mm from model min along slice axis
  offsetCenter: number;   // mm sampling plane position
  offsetEnd: number;      // mm
  contours: Contour2D[];
  outerArea: number;      // mm²
  holeArea: number;       // mm²
  netArea: number;        // mm² (outer - holes)
  perimeter: number;      // mm total cut length
  bbox: BoundingBox2D;
  minRect: MinAreaRect;   // Rotating calipers minimum W x L
  dowels: DowelHole[];
  mortiseJoints?: MortiseJoint[];
  cavityContours?: Contour2D[];
  hollowSavingsPct?: number;
  toolRadiusWarnings?: ToolRadiusWarning[];
  doubleSidedFrame?: DoubleSidedFrame;
  allowanceAppliedMm?: number;
  fitsSheet: boolean;
  fitsSheetRotated: boolean;
  detailScore: number;    // 0..1 curvature/area change relative to neighbors
  partColor: string;
  flippedOnMachine?: boolean;
}

export interface AxisAnalysis {
  axis: SliceAxis;
  sliceCount: number;
  axisLength: number;        // mm along slicing axis
  maxSliceWidth: number;     // mm (shorter side of largest slice)
  maxSliceLength: number;    // mm (longer side of largest slice)
  minSheetWidth: number;     // mm required sheet width (axis-aligned or rotated)
  minSheetLength: number;    // mm required sheet length
  totalCutPerimeter: number; // m
  totalAreaM2: number;       // m²
  estimatedSheets: number;
  isRecommended?: boolean;
}

export interface MaterialPreset {
  id: string;
  nameAr: string;
  nameEn: string;
  category: 'foam' | 'wood' | 'acrylic';
  defaultThickness: number;
  availableThicknesses: number[];
  colorHex: string;
  edgeColorHex: string;
  defaultMode: MachineMode;
  sheetWidth: number;
  sheetLength: number;
  kerfMm: number;
  feedRate: number;
  plungeRate: number;
  spindleRpm: number;
  stepDown: number;
}

export interface BedPreset {
  id: string;
  nameAr: string;
  nameEn: string;
  width: number;  // mm
  length: number; // mm
  mode: MachineMode;
}

export interface PlacedSlice {
  sliceId: string;
  sliceNumber: number;
  tileLabel?: string; // e.g. 'A', 'B' if split
  thickness: number;
  x: number;          // placement left on sheet (mm)
  y: number;          // placement bottom on sheet (mm)
  placedWidth: number;
  placedLength: number;
  rotationDeg: number; // rotation applied relative to original contour coords
  contours: Contour2D[]; // transformed into sheet coordinates
  dowels: DowelHole[];   // transformed into sheet coordinates
  originalCenter: Vec2;
  oversized: boolean;
  clipRect?: BoundingBox2D; // used when tiling an oversized slice
}

export interface NestingSheet {
  sheetIndex: number; // 0-based
  sheetNumber: number;
  width: number;      // bed/sheet width (mm)
  length: number;     // bed/sheet length (mm)
  usedWidth: number;  // actual minimum width needed on this sheet
  usedLength: number; // actual minimum length needed on this sheet
  placements: PlacedSlice[];
  usedArea: number;
  utilizationPct: number;
  totalCutPerimeter: number; // mm
  hasOversized: boolean;
}

export interface NestingResult {
  sheets: NestingSheet[];
  totalSheets: number;
  overallMinWidth: number;  // smallest width across all slices (rotated)
  overallMinLength: number; // smallest length across all slices (rotated)
  maxUsedSheetWidth: number;
  maxUsedSheetLength: number;
  utilizationPct: number;
  wastePct: number;
  totalNetAreaM2: number;
  totalSheetAreaM2: number;
  totalCutLengthM: number;
  oversizedCount: number;
  tiledCount: number;
}

export interface NestingSettings {
  sheetWidth: number;      // mm
  sheetLength: number;     // mm
  marginMm: number;        // border margin on sheet
  spacingMm: number;       // spacing/kerf gap between slices
  autoRotate: boolean;     // use min-area rotation & 90° flip
  enableTiling: boolean;   // split slices larger than bed into tiles
}

export interface MachiningSettings {
  mode: MachineMode;
  toolDiameterMm: number;  // CNC bit or laser kerf
  stepDownMm: number;      // depth per pass (CNC)
  feedRateMmMin: number;
  plungeRateMmMin: number;
  spindleRpm: number;
  safeZMm: number;
  tabsEnabled: boolean;
  tabCount: number;
  tabWidthMm: number;
  tabHeightMm: number;
  dowelsEnabled: boolean;
  dowelType: DowelType;
  dowelDiameterMm: number;
  dowelDepthMm: number;
  dowelEdgeMarginMm: number;
  dowelToleranceMm: number;
  dowelCount: 2 | 3;
  mortiseEnabled: boolean;
  mortiseWidthMm: number;
  mortiseLengthMm: number;
  mortiseDepthMm: number;
  mortiseToleranceMm: number;
  allowanceMm: number;
  doubleSidedFrameEnabled: boolean;
  flipFrameMarginMm: number;
  engraveLabels: boolean;
  engraveHiddenGlueFace: boolean;
  cutInnerFirst: boolean;
  exportGroundToZ0: boolean;
  laserPowerPct: number;
  laserSpeedMmS: number;
}

export const MATERIAL_PRESETS: MaterialPreset[] = [
  {
    id: 'eps_foam_50',
    nameAr: 'فوم أبيض EPS — 50 مم',
    nameEn: 'EPS White Foam — 50mm',
    category: 'foam',
    defaultThickness: 50,
    availableThicknesses: [20, 30, 40, 50, 80, 100],
    colorHex: '#EEF2F5',
    edgeColorHex: '#D1D9E0',
    defaultMode: 'cnc',
    sheetWidth: 1000,
    sheetLength: 2000,
    kerfMm: 6,
    feedRate: 3000,
    plungeRate: 1200,
    spindleRpm: 16000,
    stepDown: 25,
  },
  {
    id: 'xps_foam_30',
    nameAr: 'فوم مضغوط XPS — 30 مم',
    nameEn: 'XPS Dense Foam — 30mm',
    category: 'foam',
    defaultThickness: 30,
    availableThicknesses: [20, 30, 40, 50],
    colorHex: '#DCEBF0',
    edgeColorHex: '#9EC0CB',
    defaultMode: 'cnc',
    sheetWidth: 600,
    sheetLength: 1250,
    kerfMm: 6,
    feedRate: 2600,
    plungeRate: 1000,
    spindleRpm: 16000,
    stepDown: 15,
  },
  {
    id: 'plywood_18',
    nameAr: 'أبلكاش / بليوود — 18 مم',
    nameEn: 'Birch Plywood — 18mm',
    category: 'wood',
    defaultThickness: 18,
    availableThicknesses: [6, 9, 12, 15, 18, 24],
    colorHex: '#E5CFA8',
    edgeColorHex: '#B68E57',
    defaultMode: 'cnc',
    sheetWidth: 1220,
    sheetLength: 2440,
    kerfMm: 6,
    feedRate: 1800,
    plungeRate: 600,
    spindleRpm: 18000,
    stepDown: 6,
  },
  {
    id: 'mdf_12',
    nameAr: 'خشب MDF — 12 مم',
    nameEn: 'MDF Board — 12mm',
    category: 'wood',
    defaultThickness: 12,
    availableThicknesses: [3, 6, 9, 12, 16, 18],
    colorHex: '#C7A97C',
    edgeColorHex: '#8E6F47',
    defaultMode: 'cnc',
    sheetWidth: 1220,
    sheetLength: 2440,
    kerfMm: 4,
    feedRate: 2000,
    plungeRate: 700,
    spindleRpm: 18000,
    stepDown: 6,
  },
  {
    id: 'plywood_6_laser',
    nameAr: 'أبلكاش ليزر — 6 مم',
    nameEn: 'Laser Plywood — 6mm',
    category: 'wood',
    defaultThickness: 6,
    availableThicknesses: [3, 4, 5, 6, 8],
    colorHex: '#E9D8B8',
    edgeColorHex: '#9C7341',
    defaultMode: 'laser',
    sheetWidth: 600,
    sheetLength: 900,
    kerfMm: 0.2,
    feedRate: 900,
    plungeRate: 500,
    spindleRpm: 0,
    stepDown: 6,
  },
  {
    id: 'acrylic_5',
    nameAr: 'أكريليك — 5 مم',
    nameEn: 'Acrylic Sheet — 5mm',
    category: 'acrylic',
    defaultThickness: 5,
    availableThicknesses: [2, 3, 5, 8, 10],
    colorHex: '#D8EBE8',
    edgeColorHex: '#639C93',
    defaultMode: 'laser',
    sheetWidth: 600,
    sheetLength: 900,
    kerfMm: 0.15,
    feedRate: 600,
    plungeRate: 300,
    spindleRpm: 0,
    stepDown: 5,
  },
];

export const BED_PRESETS: BedPreset[] = [
  { id: 'foam_1000x2000', nameAr: 'لوح فوم 100×200 سم', nameEn: 'Foam Sheet 1000×2000', width: 1000, length: 2000, mode: 'cnc' },
  { id: 'xps_600x1250', nameAr: 'لوح فوم XPS 60×125 سم', nameEn: 'XPS 600×1250', width: 600, length: 1250, mode: 'cnc' },
  { id: 'wood_1220x2440', nameAr: 'لوح خشب قياسي 122×244 سم', nameEn: 'Standard Wood 1220×2440', width: 1220, length: 2440, mode: 'cnc' },
  { id: 'cnc_1300x2500', nameAr: 'راوتر CNC 130×250 سم', nameEn: 'CNC Router 1300×2500', width: 1300, length: 2500, mode: 'cnc' },
  { id: 'laser_600x900', nameAr: 'ليزر 60×90 سم', nameEn: 'Laser Bed 600×900', width: 600, length: 900, mode: 'laser' },
  { id: 'laser_900x1300', nameAr: 'ليزر 90×130 سم', nameEn: 'Laser Bed 900×1300', width: 900, length: 1300, mode: 'laser' },
];
