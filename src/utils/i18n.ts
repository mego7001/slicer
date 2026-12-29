import type { Language, Unit } from '../types/slicer';

export interface Dictionary {
  brand: string;
  tabs: {
    model: string;
    method: string;
    nesting: string;
    export: string;
  };
  stages: {
    modelDesc: string;
    methodDesc: string;
    nestingDesc: string;
    exportDesc: string;
    nextToMethod: string;
    nextToNesting: string;
    nextToExport: string;
    prevStep: string;
  };
  methods: {
    slicesTitle: string;
    slicesSubtitle: string;
    partsTitle: string;
    partsSubtitle: string;
  };
  railTools: {
    upload: string;
    prep: string;
    slicing: string;
    thermal: string;
    slices_table: string;
    collapsePanel: string;
    currentFileLabel: string;
    loadDemoFallback: string;
  };
  primaryExportCta: string;
  modelSection: string;
  uploadModel: string;
  supportedFormats: string;
  models: {
    ramadan_train: string;
    vase: string;
    crescent_lantern: string;
    arch_monument: string;
  };
  referencePhoto: string;
  hideReference: string;
  materialSection: string;
  thicknessLabel: string;
  applyToAll: string;
  adaptiveThickness: string;
  axisSection: string;
  axisX: string;
  axisY: string;
  axisZ: string;
  recommended: string;
  dimensionsSection: string;
  totalWidth: string;
  totalDepth: string;
  totalHeight: string;
  lockAspect: string;
  sheetSection: string;
  bedPreset: string;
  sheetWidth: string;
  sheetLength: string;
  minDimsCard: string;
  minSliceWidth: string;
  minSliceLength: string;
  minSheetNeeded: string;
  sliceCount: string;
  totalCutLength: string;
  totalArea: string;
  estSheets: string;
  waste: string;
  utilization: string;
  viewModes: {
    sliced: string;
    solid: string;
    hybrid: string;
    wireframe: string;
  };
  explodedLabel: string;
  resetView: string;
  slicesTitle: string;
  slicesSubtitle: string;
  sliceColNum: string;
  sliceColThickness: string;
  sliceColMinDims: string;
  sliceColArea: string;
  sliceColStatus: string;
  sliceColActions: string;
  splitSlice: string;
  mergeSlice: string;
  fitsSheet: string;
  fitsRotated: string;
  oversized: string;
  nestingTitle: string;
  nestingSubtitle: string;
  marginLabel: string;
  spacingLabel: string;
  autoRotateLabel: string;
  enableTilingLabel: string;
  sheetLabel: string;
  minUsedSize: string;
  exportTitle: string;
  exportSubtitle: string;
  modeCnc: string;
  modeLaser: string;
  toolDiameter: string;
  stepDown: string;
  feedRate: string;
  plungeRate: string;
  spindleRpm: string;
  safeZ: string;
  tabsToggle: string;
  tabCount: string;
  dowelsToggle: string;
  dowelDiameter: string;
  engraveLabels: string;
  cutInnerFirst: string;
  laserPower: string;
  laserSpeed: string;
  downloadCurrent: string;
  downloadAllZip: string;
  downloadGuide: string;
  previewLabel: string;
  unitMm: string;
  unitCm: string;
  unitIn: string;
  optimalAngle: string;
  uploadError: string;
  uploadTooLargeError: string;
  uploadLimitHint: string;
  uploadCancelled: string;
  uploadReading: string;
  uploadIndexing: string;
  dropHint: string;
  cancelUpload: string;
  meshTrianglesLabel: string;
  previewDecimatedNote: string;
  loadingModel: string;
  oversizedWarningBanner: string;
  allFitBanner: string;
  tiledNote: string;
  enableAll: string;
  holeCountLabel: string;
  dowelCountLabel: string;
  rotateHint: string;
  qualitySection: string;
  watertightOk: string;
  nonWatertight: string;
  autoRepair: string;
  repairedMsg: string;
  rotateSection: string;
  lastSliceLabel: string;
  lastSliceKeep: string;
  lastSliceMerge: string;
  dowelDepth: string;
  dowelEdgeMargin: string;
  groundToZ0Label: string;
  undercutCol: string;
  singleSidedOk: string;
  undercutWarn: string;
  doubleSidedReq: string;
  showCutPlanes: string;
  partsTitle: string;
  partsSubtitle: string;
  splitConnected: string;
  manualPlaneCut: string;
  cutOffset: string;
  tiltAngleA: string;
  tiltAngleB: string;
  addPegLabel: string;
  pegDiameter: string;
  pegLength: string;
  applyCutBtn: string;
  resetPartsBtn: string;
  downloadPartStl: string;
  downloadSliceStl: string;
  downloadCsvReport: string;
  downloadTxtReport: string;
  componentsFound: string;
  openEdgesLabel: string;
  degenerateLabel: string;
  duplicateLabel: string;
  isolatedLabel: string;
  holesFilledLabel: string;
  invertedNormalsLabel: string;
  autoAlignBed: string;
  customVectorLabel: string;
  standardAxisLabel: string;
  vectorTiltA: string;
  vectorTiltB: string;
  allowanceLabel: string;
  lastSliceMinLabel: string;
  dowelTypeLabel: string;
  dowelCylindrical: string;
  dowelConical: string;
  toleranceLabel: string;
  mortiseToggle: string;
  mortiseWidth: string;
  mortiseLength: string;
  mortiseDepth: string;
  engraveGlueFace: string;
  hollowSection: string;
  hollowToggle: string;
  wallThickness: string;
  ribSpacing: string;
  savingsLabel: string;
  heatmapToggle: string;
  findBestOrientation: string;
  bestOrientationApplied: string;
  doubleSidedFrameToggle: string;
  flipFrameMargin: string;
  toolRadiusWarnLabel: string;
  cutModeLabel: string;
  cutModePlane: string;
  cutModeSpline: string;
  splineAmpLabel: string;
  splineFreqLabel: string;
  keyShapeLabel: string;
  keyRound: string;
  keySquare: string;
  keyNone: string;
  downloadPdfReport: string;
  sliceModeLabel: string;
  sliceMode3D: string;
  sliceMode2D: string;
  sliceModeHint3D: string;
  sliceModeHint2D: string;
  rotateSlicingHint: string;
  qualityReadyLarge: string;
  showCutLabels: string;
  cutLabelsHint: string;
  colorModeSlices: string;
  colorModeMaterial: string;
  colorModeHint: string;
  smartFlipToggle: string;
  smartFlipHint: string;
  smartFlipSummary: string;
  smartFlipNoneNeeded: string;
  machinePoseCol: string;
  machinePoseNormal: string;
  machinePoseFlipped: string;
  recommendFlipTag: string;
  smoothSection: string;
  smoothOff: string;
  smoothLight: string;
  smoothMedium: string;
  smoothHigh: string;
  autoSmoothOnUpload: string;
  preserveSharpEdges: string;
  smoothHint: string;
  smoothActiveBadge: string;
  rotate360Section: string;
  rotate360Hint: string;
  rotate360AxisTag: string;
  rotate360Reset: string;
}

export const I18N: Record<Language, Dictionary> = {
  ar: {
    brand: 'مقطع',
    tabs: {
      model: 'المجسم',
      method: 'الطريقة (الأجزاء / الشرائح)',
      nesting: 'الألواح',
      export: 'التصدير',
    },
    stages: {
      modelDesc: 'رفع المجسم وضبط الأبعاد والتنعيم والإصلاح',
      methodDesc: 'اختر التقطيع إلى شرائح أو التقسيم إلى أجزاء',
      nestingDesc: 'مقاس اللوح وترتيب القطع لتقليل الهالك',
      exportDesc: 'إعداد مسارات الماكينة وتحميل ملفات القص',
      nextToMethod: 'التالي: اختيار الطريقة',
      nextToNesting: 'التالي: تخطيط الألواح',
      nextToExport: 'التالي: استوديو التصدير',
      prevStep: 'السابق',
    },
    methods: {
      slicesTitle: 'تقطيع إلى شرائح',
      slicesSubtitle: 'شرائح طبقية للراوتر 3D أو الليزر 2D',
      partsTitle: 'تقسيم إلى أجزاء',
      partsSubtitle: 'فصل كتل أو قص بمستوى/منحنى مع تعشيقة',
    },
    railTools: {
      upload: 'رفع ملف',
      prep: 'التجهيز والتنعيم',
      slicing: 'التقطيع والخامة',
      thermal: 'الحراري والاتجاه',
      slices_table: 'جدول الشرائح',
      collapsePanel: 'طي اللوحة',
      currentFileLabel: 'المجسم النشط',
      loadDemoFallback: 'استعادة النموذج الافتراضي',
    },
    primaryExportCta: 'تصدير الملفات',
    modelSection: 'المجسم ثلاثي الأبعاد',
    uploadModel: 'رفع مجسم 3D',
    supportedFormats: 'STL · OBJ · GLB · GLTF',
    models: {
      ramadan_train: 'قطار الفانوس الاحتفالي',
      vase: 'مزهرية كلاسيكية مفرغة',
      crescent_lantern: 'هلال ونجمة رمضانية',
      arch_monument: 'قوس معماري مفرغ',
    },
    referencePhoto: 'صورة المرجع',
    hideReference: 'إخفاء المرجع',
    materialSection: 'الخامة والتخانة الافتراضية',
    thicknessLabel: 'تخانة الشريحة',
    applyToAll: 'تطبيق على الكل',
    adaptiveThickness: 'توزيع ذكي للتخانة',
    axisSection: 'اتجاه التقطيع ومقارنة المحاور',
    axisX: 'عرضي X',
    axisY: 'أفقي Y (طبقات)',
    axisZ: 'طولي Z',
    recommended: 'الأقل هالكاً',
    dimensionsSection: 'الأبعاد الإجمالية للمجسم',
    totalWidth: 'العرض (X)',
    totalDepth: 'العمق (Z)',
    totalHeight: 'الارتفاع (Y)',
    lockAspect: 'قفل النسبة',
    sheetSection: 'مقاس اللوح / طاولة الماكينة',
    bedPreset: 'مقاس جاهز',
    sheetWidth: 'عرض اللوح',
    sheetLength: 'طول اللوح',
    minDimsCard: 'أقل عرض وأقل طول مطلوبين',
    minSliceWidth: 'أقل عرض للشريحة',
    minSliceLength: 'أقل طول للشريحة',
    minSheetNeeded: 'أصغر لوح يكفي كل الشرائح',
    sliceCount: 'عدد الشرائح',
    totalCutLength: 'طول مسار القص',
    totalArea: 'صافي المساحة',
    estSheets: 'عدد الألواح',
    waste: 'الهالك',
    utilization: 'نسبة الاستغلال',
    viewModes: {
      sliced: 'شرائح',
      solid: 'مجسم كامل',
      hybrid: 'مدمج',
      wireframe: 'شبكة',
    },
    explodedLabel: 'تفكيك الطبقات',
    resetView: 'إعادة الضبط',
    slicesTitle: 'إدارة تخانة كل شريحة',
    slicesSubtitle: 'عدّل تخانة أي شريحة بشكل مستقل أو وزّع التخانة تلقائياً حسب دقة التفاصيل.',
    sliceColNum: 'الشريحة',
    sliceColThickness: 'التخانة',
    sliceColMinDims: 'أقل عرض × طول',
    sliceColArea: 'المساحة والمحيط',
    sliceColStatus: 'الحالة مع اللوح',
    sliceColActions: 'إجراءات',
    splitSlice: 'تقسيم',
    mergeSlice: 'دمج',
    fitsSheet: 'مناسب',
    fitsRotated: 'مناسب بعد التدوير',
    oversized: 'أكبر من اللوح',
    nestingTitle: 'تخطيط الألواح وتوزيع الشرائح',
    nestingSubtitle: 'توزيع تلقائي للشرائح على ألواح الفوم أو الخشب لتقليل الهالك وإيجاد أقل مقاس مطلوب.',
    marginLabel: 'هامش الحافة',
    spacingLabel: 'المسافة بين القطع',
    autoRotateLabel: 'تدوير ذكي لأقل عرض وطول',
    enableTilingLabel: 'تقسيم القطع الأكبر من اللوح',
    sheetLabel: 'لوح',
    minUsedSize: 'أقل مساحة مستخدمة باللوح',
    exportTitle: 'تصدير ملفات CNC والقص بالليزر',
    exportSubtitle: 'جهّز مسارات القص وثقوب التجميع والترقيم بصيغ DXF وSVG وG-Code الجاهزة للماكينات.',
    modeCnc: 'راوتر CNC (فوم / خشب)',
    modeLaser: 'قص بالليزر',
    toolDiameter: 'قطر البنطة / الكيرف',
    stepDown: 'عمق النزول بالمرحلة',
    feedRate: 'سرعة القطع',
    plungeRate: 'سرعة النزول',
    spindleRpm: 'سرعة الدوران RPM',
    safeZ: 'الارتفاع الآمن Z',
    tabsToggle: 'جسور تثبيت (Tabs)',
    tabCount: 'عدد الجسور',
    dowelsToggle: 'ثقوب تجميع (خوابير/أسياخ)',
    dowelDiameter: 'قطر الخابور',
    engraveLabels: 'حفر رقم وتخانة الشريحة',
    cutInnerFirst: 'قص الداخلي قبل الخارجي',
    laserPower: 'قدرة الليزر %',
    laserSpeed: 'سرعة الليزر (مم/ث)',
    downloadCurrent: 'تحميل اللوح الحالي',
    downloadAllZip: 'تحميل كل الملفات (ZIP)',
    downloadGuide: 'دليل التجميع للورشة',
    previewLabel: 'معاينة الكود',
    unitMm: 'مم',
    unitCm: 'سم',
    unitIn: 'بوصة',
    optimalAngle: 'زاوية التدوير المثلى',
    uploadError: 'تعذّر قراءة ملف المجسم. تأكد أنه بصيغة STL أو OBJ أو GLB صالحة.',
    uploadTooLargeError: 'حجم الملف يتجاوز الحد الأقصى المسموح به (200 ميجابايت).',
    uploadLimitHint: 'حتى 200 ميجابايت',
    uploadCancelled: 'تم إلغاء رفع الملف.',
    uploadReading: 'جارٍ قراءة وتحليل الملف على دفعات...',
    uploadIndexing: 'جارٍ تجهيز أبعاد المجسم للتقطيع السريع...',
    dropHint: 'أو اسحب وأفلت ملف STL هنا',
    cancelUpload: 'إلغاء',
    meshTrianglesLabel: 'مثلث',
    previewDecimatedNote: 'معاينة 3D متصلة وخفيفة · التقطيع والتصدير بدقة كاملة',
    loadingModel: 'جارٍ تحميل وتقطيع المجسم...',
    oversizedWarningBanner: 'توجد شرائح أكبر من مقاس اللوح الحالي. فعّل «تقسيم القطع الأكبر» في تبويب الألواح أو كبّر مقاس اللوح.',
    allFitBanner: 'جميع الشرائح مناسبة لمقاس اللوح المحدد وجاهزة للتصدير.',
    tiledNote: 'مقسّمة إلى أجزاء',
    enableAll: 'تفعيل الكل',
    holeCountLabel: 'فتحات داخلية',
    dowelCountLabel: 'ثقوب التجميع',
    rotateHint: 'اسحب للدوران · عجلة الماوس للتكبير · اضغط على شريحة لتحديدها',
    qualitySection: 'فحص وإصلاح المجسم (Manifold)',
    watertightOk: 'مغلق وصالح للتقطيع',
    nonWatertight: 'حواف مفتوحة أو أخطاء',
    autoRepair: 'إصلاح تلقائي',
    repairedMsg: 'تم تنظيف المثلثات وضبط الاتجاه والأرضية.',
    rotateSection: 'تدوير اتجاه التشريح 90°',
    lastSliceLabel: 'الشريحة الأخيرة الرفيعة',
    lastSliceKeep: 'إبقاء مستقلة',
    lastSliceMerge: 'دمج مع السابقة',
    dowelDepth: 'عمق الثقب',
    dowelEdgeMargin: 'هامش الحافة',
    groundToZ0Label: 'تصفير القاع عند Z=0 وتوسيط المحاور',
    undercutCol: 'فحص 3-Axis',
    singleSidedOk: 'وجه واحد',
    undercutWarn: 'بروز/زاوية سالبة',
    doubleSidedReq: 'يحتاج وجهين',
    showCutPlanes: 'خطوط القطع',
    partsTitle: 'تقسيم الأجزاء والقطع اليدوي',
    partsSubtitle: 'افصل الكتل غير المتلامسة تلقائياً أو اقص جزءاً محدداً بمستوى قطع مائل مع إضافة تعشيقة للتجميع.',
    splitConnected: 'فصل الأجزاء غير المتلامسة',
    manualPlaneCut: 'القطع اليدوي بمستوى مخصص',
    cutOffset: 'موضع القطع',
    tiltAngleA: 'ميل أفقي',
    tiltAngleB: 'ميل رأسي',
    addPegLabel: 'إضافة تعشيقة تثبيت (Peg)',
    pegDiameter: 'قطر التعشيقة',
    pegLength: 'طول التعشيقة',
    applyCutBtn: 'تنفيذ القص',
    resetPartsBtn: 'إعادة ضبط الأجزاء',
    downloadPartStl: 'تحميل STL',
    downloadSliceStl: 'STL',
    downloadCsvReport: 'تقرير CSV',
    downloadTxtReport: 'تقرير TXT',
    componentsFound: 'كتل منفصلة',
    openEdgesLabel: 'حواف مفتوحة',
    degenerateLabel: 'مثلثات تالفة',
    duplicateLabel: 'مكررة',
    isolatedLabel: 'نقاط معزولة',
    holesFilledLabel: 'ثقوب مغلقة',
    invertedNormalsLabel: 'اتجاه معكوس',
    autoAlignBed: 'محاذاة تلقائية للقاعدة',
    customVectorLabel: 'قطع مائل مخصص',
    standardAxisLabel: 'محاور قياسية',
    vectorTiltA: 'زاوية ميل X',
    vectorTiltB: 'زاوية ميل Z',
    allowanceLabel: 'خلوص الصنفرة (+)',
    lastSliceMinLabel: 'حد دمج الأخيرة',
    dowelTypeLabel: 'نوع الخابور',
    dowelCylindrical: 'أسطواني',
    dowelConical: 'مخروطي',
    toleranceLabel: 'خلوص الملاءمة',
    mortiseToggle: 'تعشيق لسان ومجرى (منع دوران)',
    mortiseWidth: 'عرض اللسان',
    mortiseLength: 'طول اللسان',
    mortiseDepth: 'عمق المجرى',
    engraveGlueFace: 'ترقيم غائر بوجه اللصق',
    hollowSection: 'التجويف الداخلي بدعامات (Smart Hollowing)',
    hollowToggle: 'تفعيل التفريغ لتوفير الخامة',
    wallThickness: 'سُمك الجدار',
    ribSpacing: 'تباعد الدعامات',
    savingsLabel: 'وفر الخامة',
    heatmapToggle: 'تلوين حراري Undercut',
    findBestOrientation: 'أفضل زاوية توجيه',
    bestOrientationApplied: 'تم تطبيق أفضل توجيه',
    doubleSidedFrameToggle: 'إطار وفتحات قلب للوجهين (180°)',
    flipFrameMargin: 'هامش الإطار',
    toolRadiusWarnLabel: 'زوايا أضيق من الريشة',
    cutModeLabel: 'نمط القطع',
    cutModePlane: 'مستوى حر',
    cutModeSpline: 'منحني موجي',
    splineAmpLabel: 'ارتفاع الموجة',
    splineFreqLabel: 'تكرار الموجة',
    keyShapeLabel: 'شكل التعشيقة',
    keyRound: 'دائرية',
    keySquare: 'مربعة',
    keyNone: 'بدون',
    downloadPdfReport: 'دليل التجميع المصور (PDF)',
    sliceModeLabel: 'نوع تشكيل الشرائح',
    sliceMode3D: 'نحت 3D (راوتر)',
    sliceMode2D: 'قص 2D مسطح (ليزر)',
    sliceModeHint3D: 'يحافظ على التشكيل الثلاثي الأبعاد والأسطح المائلة والدورانات للراوتر 3 محاور',
    sliceModeHint2D: 'تقطيع ثنائي الأبعاد مسطح مناسب لماكينات الليزر وتفريغ الألواح',
    rotateSlicingHint: 'يوجّه مستويات التشريح على X أو Y أو Z دون تحريك المجسم نفسه',
    qualityReadyLarge: 'جاهز للتقطيع بدقة كاملة',
    showCutLabels: 'كتابة الخطوط',
    cutLabelsHint: 'إظهار أو إخفاء أرقام ومقاسات خطوط القطع',
    colorModeSlices: 'ألوان الشرائح',
    colorModeMaterial: 'لون الخامة',
    colorModeHint: 'تلوين كل شريحة بلون مميز لتمييز القطع عن بعضها بوضوح',
    smartFlipToggle: 'عكس وضع الشرائح ذكياً (180°) لأقصى منحنيات',
    smartFlipHint: 'يقترح ويعكس الشرائح ذات الميول السفلية على الماكينة لجلب كل الكيرفات دون تغيير عرض الشريحة',
    smartFlipSummary: 'شرائح مقلوبة 180° على الماكينة',
    smartFlipNoneNeeded: 'كل الشرائح في الوضع القياسي حالياً',
    machinePoseCol: 'وضع الماكينة',
    machinePoseNormal: 'عادي ↑',
    machinePoseFlipped: 'معكوس 180° ↻',
    recommendFlipTag: 'يُفضّل عكسها',
    smoothSection: 'تنعيم الأسطح (إزالة حدة المثلثات)',
    smoothOff: 'أصلي',
    smoothLight: 'خفيف',
    smoothMedium: 'متوسط',
    smoothHigh: 'ناعم جداً',
    autoSmoothOnUpload: 'تنعيم تلقائي عند رفع STL',
    preserveSharpEdges: 'حماية الزوايا القائمة',
    smoothHint: 'ينعّم مثلثات STL والنهايات الحادة لتصبح الأسطح ملساء دون تقليص المقاس',
    smoothActiveBadge: 'ملساء',
    rotate360Section: 'تدوير خطوط ومحاور التقطيع',
    rotate360Hint: 'تتحرك خطوط التقطيع ومحاور القص من 0° إلى 360° حول المجسم الثابت لتقارن الوضعيات بصرياً وتختار الأنسب.',
    rotate360AxisTag: 'الدوران حول محور',
    rotate360Reset: 'تصفير 0°',
  },
  en: {
    brand: "Maqta'",
    tabs: {
      model: '3D Model',
      method: 'Method (Parts / Slices)',
      nesting: 'Sheets',
      export: 'Export',
    },
    stages: {
      modelDesc: 'Upload 3D file, set size, smooth surfaces & repair',
      methodDesc: 'Choose layered slicing or whole-part segmentation',
      nestingDesc: 'Sheet sizing & 2D layout nesting',
      exportDesc: 'Toolpaths & machine file package',
      nextToMethod: 'Next: Method',
      nextToNesting: 'Next: Sheets',
      nextToExport: 'Next: Export Studio',
      prevStep: 'Back',
    },
    methods: {
      slicesTitle: 'Layer Slicing',
      slicesSubtitle: '3D carved CNC or 2D laser slabs',
      partsTitle: 'Part Segmentation',
      partsSubtitle: 'Split shells or plane/spline cut with pegs',
    },
    railTools: {
      upload: 'Upload',
      prep: 'Prep & Smooth',
      slicing: 'Slices & Material',
      thermal: 'Thermal & Axis',
      slices_table: 'Slices List',
      collapsePanel: 'Collapse panel',
      currentFileLabel: 'Active Model',
      loadDemoFallback: 'Restore studio sample',
    },
    primaryExportCta: 'Export Files',
    modelSection: '3D Model',
    uploadModel: 'Upload 3D File',
    supportedFormats: 'STL · OBJ · GLB · GLTF',
    models: {
      ramadan_train: 'Festive Lantern Train',
      vase: 'Classic Hollow Vase',
      crescent_lantern: 'Crescent & Star',
      arch_monument: 'Islamic Arch Portal',
    },
    referencePhoto: 'Reference',
    hideReference: 'Hide Ref',
    materialSection: 'Material & Base Thickness',
    thicknessLabel: 'Slice Thickness',
    applyToAll: 'Apply to All',
    adaptiveThickness: 'Adaptive Thickness',
    axisSection: 'Slice Axis Comparison',
    axisX: 'Width X',
    axisY: 'Height Y (Layers)',
    axisZ: 'Length Z',
    recommended: 'Optimal',
    dimensionsSection: 'Overall Model Dimensions',
    totalWidth: 'Width (X)',
    totalDepth: 'Depth (Z)',
    totalHeight: 'Height (Y)',
    lockAspect: 'Lock Ratio',
    sheetSection: 'Working Sheet / Bed Size',
    bedPreset: 'Bed Preset',
    sheetWidth: 'Sheet Width',
    sheetLength: 'Sheet Length',
    minDimsCard: 'Minimum Required Width & Length',
    minSliceWidth: 'Min Slice Width',
    minSliceLength: 'Min Slice Length',
    minSheetNeeded: 'Smallest Sheet That Fits All',
    sliceCount: 'Slices',
    totalCutLength: 'Cut Length',
    totalArea: 'Net Area',
    estSheets: 'Sheets',
    waste: 'Waste',
    utilization: 'Efficiency',
    viewModes: {
      sliced: 'Sliced',
      solid: 'Solid',
      hybrid: 'Hybrid',
      wireframe: 'Wire',
    },
    explodedLabel: 'Explode Layers',
    resetView: 'Reset View',
    slicesTitle: 'Per-Slice Thickness Manager',
    slicesSubtitle: 'Adjust each slice thickness individually or auto-distribute by geometric detail.',
    sliceColNum: 'Slice',
    sliceColThickness: 'Thickness',
    sliceColMinDims: 'Min W × L',
    sliceColArea: 'Area & Perimeter',
    sliceColStatus: 'Sheet Fit',
    sliceColActions: 'Actions',
    splitSlice: 'Split',
    mergeSlice: 'Merge',
    fitsSheet: 'Fits',
    fitsRotated: 'Fits Rotated',
    oversized: 'Oversized',
    nestingTitle: '2D Sheet Nesting & Layout',
    nestingSubtitle: 'Auto-pack slices onto foam or wood sheets to minimize waste and find minimum sheet size.',
    marginLabel: 'Edge Margin',
    spacingLabel: 'Part Spacing',
    autoRotateLabel: 'Smart rotate for min W × L',
    enableTilingLabel: 'Auto-tile oversized slices',
    sheetLabel: 'Sheet',
    minUsedSize: 'Minimum Used Footprint',
    exportTitle: 'CNC & Laser Cut Export',
    exportSubtitle: 'Generate DXF, SVG, and G-Code toolpaths with alignment dowels and engraved slice labels.',
    modeCnc: 'CNC Router (Foam / Wood)',
    modeLaser: 'Laser Cutter',
    toolDiameter: 'Bit / Kerf Diameter',
    stepDown: 'Pass Depth',
    feedRate: 'Feed Rate',
    plungeRate: 'Plunge Rate',
    spindleRpm: 'Spindle RPM',
    safeZ: 'Safe Z',
    tabsToggle: 'Holding Tabs',
    tabCount: 'Tab Count',
    dowelsToggle: 'Alignment Dowel Holes',
    dowelDiameter: 'Dowel Diameter',
    engraveLabels: 'Engrave Slice Labels',
    cutInnerFirst: 'Cut Inner Holes First',
    laserPower: 'Laser Power %',
    laserSpeed: 'Laser Speed (mm/s)',
    downloadCurrent: 'Download Sheet',
    downloadAllZip: 'Download All (ZIP)',
    downloadGuide: 'Assembly Guide',
    previewLabel: 'Code Preview',
    unitMm: 'mm',
    unitCm: 'cm',
    unitIn: 'in',
    optimalAngle: 'Optimal Angle',
    uploadError: 'Failed to load model file. Please provide a valid STL, OBJ, or GLB file.',
    uploadTooLargeError: 'File size exceeds the maximum supported limit (200 MB).',
    uploadLimitHint: 'Up to 200 MB',
    uploadCancelled: 'Upload cancelled.',
    uploadReading: 'Streaming & parsing STL in chunks...',
    uploadIndexing: 'Indexing mesh bounds for fast slicing...',
    dropHint: 'or drag & drop STL file here',
    cancelUpload: 'Cancel',
    meshTrianglesLabel: 'tris',
    previewDecimatedNote: 'Solid simplified 3D preview · Full-resolution slicing & export',
    loadingModel: 'Loading and slicing model...',
    oversizedWarningBanner: 'Some slices exceed the current sheet size. Enable auto-tiling in Sheets or increase bed size.',
    allFitBanner: 'All slices fit within the selected sheet dimensions and are ready to export.',
    tiledNote: 'Split into tiles',
    enableAll: 'Enable All',
    holeCountLabel: 'Inner Holes',
    dowelCountLabel: 'Dowel Holes',
    rotateHint: 'Drag to orbit · Scroll to zoom · Click a slice to inspect',
    qualitySection: 'Mesh Check & Repair',
    watertightOk: 'Watertight / Ready',
    nonWatertight: 'Open edges detected',
    autoRepair: 'Auto-Repair',
    repairedMsg: 'Cleaned triangles, normals & grounded base.',
    rotateSection: 'Rotate Slicing Axis 90°',
    lastSliceLabel: 'Thin Last Slice',
    lastSliceKeep: 'Keep Separate',
    lastSliceMerge: 'Merge w/ Previous',
    dowelDepth: 'Hole Depth',
    dowelEdgeMargin: 'Edge Margin',
    groundToZ0Label: 'Center & Ground Exported STLs to Z=0',
    undercutCol: '3-Axis Check',
    singleSidedOk: 'Single-sided',
    undercutWarn: 'Undercut',
    doubleSidedReq: 'Double-sided',
    showCutPlanes: 'Cut Planes',
    partsTitle: 'Part Segmentation & Plane Cut',
    partsSubtitle: 'Auto-separate disconnected shells or cut any region with a custom angled plane and alignment peg.',
    splitConnected: 'Split Connected Parts',
    manualPlaneCut: 'Manual Plane Cut',
    cutOffset: 'Cut Position',
    tiltAngleA: 'Tilt A',
    tiltAngleB: 'Tilt B',
    addPegLabel: 'Add Alignment Peg',
    pegDiameter: 'Peg Diameter',
    pegLength: 'Peg Length',
    applyCutBtn: 'Execute Cut',
    resetPartsBtn: 'Reset Parts',
    downloadPartStl: 'Export STL',
    downloadSliceStl: 'STL',
    downloadCsvReport: 'CSV Report',
    downloadTxtReport: 'TXT Report',
    componentsFound: 'components',
    openEdgesLabel: 'open edges',
    degenerateLabel: 'degenerate',
    duplicateLabel: 'duplicate',
    isolatedLabel: 'isolated',
    holesFilledLabel: 'holes filled',
    invertedNormalsLabel: 'inverted',
    autoAlignBed: 'Auto-Align to Bed',
    customVectorLabel: 'Custom Vector',
    standardAxisLabel: 'Standard Axis',
    vectorTiltA: 'Tilt X',
    vectorTiltB: 'Tilt Z',
    allowanceLabel: 'Sanding Stock (+)',
    lastSliceMinLabel: 'Merge Threshold',
    dowelTypeLabel: 'Dowel Type',
    dowelCylindrical: 'Cylindrical',
    dowelConical: 'Conical',
    toleranceLabel: 'Fit Tolerance',
    mortiseToggle: 'Mortise & Tenon (Anti-rotation)',
    mortiseWidth: 'Key Width',
    mortiseLength: 'Key Length',
    mortiseDepth: 'Key Depth',
    engraveGlueFace: 'Hidden Glue-Face Part ID',
    hollowSection: 'Smart Hollowing & Ribs',
    hollowToggle: 'Hollow thick slices to save material',
    wallThickness: 'Wall Thick',
    ribSpacing: 'Rib Spacing',
    savingsLabel: 'Saved',
    heatmapToggle: 'Undercut Heatmap',
    findBestOrientation: 'Optimal Orientation',
    bestOrientationApplied: 'Best orientation applied',
    doubleSidedFrameToggle: 'Double-Sided Flip Frame (180°)',
    flipFrameMargin: 'Frame Margin',
    toolRadiusWarnLabel: 'Sharp Corners',
    cutModeLabel: 'Cut Surface',
    cutModePlane: 'Free Plane',
    cutModeSpline: 'Spline Wave',
    splineAmpLabel: 'Wave Amp',
    splineFreqLabel: 'Wave Freq',
    keyShapeLabel: 'Key Shape',
    keyRound: 'Round',
    keySquare: 'Square',
    keyNone: 'None',
    downloadPdfReport: 'Exploded PDF Report',
    sliceModeLabel: 'Slice Geometry',
    sliceMode3D: '3D Carved (CNC)',
    sliceMode2D: '2D Flat (Laser)',
    sliceModeHint3D: 'Preserves sculpted 3D curved & sloped surfaces for 3-Axis CNC routers',
    sliceModeHint2D: 'Flat vertical 2D profile extrusions for laser cutting',
    rotateSlicingHint: 'Orients slicing planes along X, Y, or Z without rotating the mesh',
    qualityReadyLarge: 'Ready for full-res slicing',
    showCutLabels: 'Line Labels',
    cutLabelsHint: 'Show or hide cut line labels and thicknesses',
    colorModeSlices: 'Color Slices',
    colorModeMaterial: 'Material',
    colorModeHint: 'Color each slice distinctly to tell adjacent pieces apart',
    smartFlipToggle: 'Smart 180° Machine Flip for Max Curves',
    smartFlipHint: 'Auto-flips slices whose downward curves carve cleaner upside down without changing sheet width',
    smartFlipSummary: 'slices flipped 180° on CNC',
    smartFlipNoneNeeded: 'All slices cut upright cleanly',
    machinePoseCol: 'CNC Pose',
    machinePoseNormal: 'Upright ↑',
    machinePoseFlipped: 'Flipped 180° ↻',
    recommendFlipTag: 'Flip suggested',
    smoothSection: 'Surface Smoothing',
    smoothOff: 'Original',
    smoothLight: 'Light',
    smoothMedium: 'Medium',
    smoothHigh: 'Ultra',
    autoSmoothOnUpload: 'Auto-smooth on STL upload',
    preserveSharpEdges: 'Preserve sharp 90° edges',
    smoothHint: 'Smooths STL triangle facets & sharp ends without shrinking model size',
    smoothActiveBadge: 'Smooth',
    rotate360Section: 'Rotate Cut Lines & Axes',
    rotate360Hint: 'Rotates cut lines, frames, and slicing axes 0°–360° around the stationary model for visual comparison.',
    rotate360AxisTag: 'Spin Axis',
    rotate360Reset: 'Reset 0°',
  },
};

export function unitToMmFactor(unit: Unit): number {
  return unit === 'cm' ? 10 : unit === 'in' ? 25.4 : 1;
}

export function formatDim(mm: number, unit: Unit, decimals?: number): string {
  const factor = unitToMmFactor(unit);
  const dec = decimals ?? (unit === 'mm' ? 0 : unit === 'in' ? 2 : 1);
  return `${(mm / factor).toFixed(dec)}`;
}

export function formatDimWithUnit(mm: number, unit: Unit, lang: Language): string {
  const unitLabel =
    unit === 'mm' ? I18N[lang].unitMm : unit === 'cm' ? I18N[lang].unitCm : I18N[lang].unitIn;
  return `${formatDim(mm, unit)} ${unitLabel}`;
}
