import * as THREE from 'three';
import type { BuiltinModelId, Triangle } from '../types/slicer';

export interface BuiltModel {
  group: THREE.Group;
  defaultSizeMm: { x: number; y: number; z: number };
  triangles: Triangle[];
}

/**
 * Extracts world-space triangles from any THREE.Group (procedural or uploaded)
 * for exact mesh-plane slicing.
 */
export function extractTrianglesFromGroup(root: THREE.Group): Triangle[] {
  root.updateMatrixWorld(true);
  const triangles: Triangle[] = [];
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    if (!geom) return;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const index = geom.getIndex();
    const mat = obj.matrixWorld;

    const pushTri = (i0: number, i1: number, i2: number) => {
      va.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      vb.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      vc.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      triangles.push({
        a: { x: va.x, y: va.y, z: va.z },
        b: { x: vb.x, y: vb.y, z: vb.z },
        c: { x: vc.x, y: vc.y, z: vc.z },
      });
    };

    if (index) {
      const arr = index.array;
      for (let i = 0; i < arr.length; i += 3) {
        pushTri(arr[i], arr[i + 1], arr[i + 2]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        pushTri(i, i + 1, i + 2);
      }
    }
  });

  return triangles;
}

/** Helper to create an 8-pointed Islamic star THREE.Shape. */
function makeStarShape(outerR: number, innerR: number, points = 8): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / (points * 2)) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/** Helper to create a rounded stadium / oval plinth shape. */
function makeStadiumShape(halfLen: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.absarc(-halfLen, 0, radius, Math.PI / 2, (Math.PI * 3) / 2, false);
  shape.absarc(halfLen, 0, radius, -Math.PI / 2, Math.PI / 2, false);
  shape.closePath();
  return shape;
}

/**
 * Builds the hero festive locomotive prop inspired by the user's attached reference image:
 * smiling driver in red cap & vest steering a green-and-gold train with an 8-pointed star
 * headlamp, cowcatcher, spoked wheels, and tufted red bench carriage on a cream oval base.
 */
function buildRamadanTrain(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'RamadanLanternTrain';

  // Calibrated PBR palette inspired directly by the attached photo
  const greenBodyMat = new THREE.MeshStandardMaterial({ color: 0x1e4d3a, roughness: 0.62, metalness: 0.08 });
  const goldTrimMat = new THREE.MeshStandardMaterial({ color: 0xc99632, roughness: 0.28, metalness: 0.82 });
  const burgundyMat = new THREE.MeshStandardMaterial({ color: 0x8e2b2b, roughness: 0.72, metalness: 0.04 });
  const leatherRedMat = new THREE.MeshStandardMaterial({ color: 0x7a2224, roughness: 0.52, metalness: 0.05 });
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0xb89d7d, roughness: 0.86, metalness: 0.02 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xdfad87, roughness: 0.68, metalness: 0.0 });
  const cheekMat = new THREE.MeshStandardMaterial({ color: 0xd97d6e, roughness: 0.72, metalness: 0.0 });
  const beardMat = new THREE.MeshStandardMaterial({ color: 0x3f2419, roughness: 0.88, metalness: 0.0 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b8,
    emissive: 0xffc652,
    emissiveIntensity: 0.9,
    roughness: 0.2,
    metalness: 0.0,
  });

  // 1. Rounded oval stone plinth base
  const plinthShape = makeStadiumShape(520, 310);
  const plinthGeom = new THREE.ExtrudeGeometry(plinthShape, {
    depth: 62,
    bevelEnabled: true,
    bevelThickness: 12,
    bevelSize: 10,
    bevelSegments: 2,
    curveSegments: 24,
  });
  plinthGeom.rotateX(Math.PI / 2);
  const plinth = new THREE.Mesh(plinthGeom, plinthMat);
  plinth.position.set(0, 74, 0);
  group.add(plinth);

  // Subtle gold base rim strip
  const rimShape = makeStadiumShape(524, 313);
  const rimGeom = new THREE.ExtrudeGeometry(rimShape, {
    depth: 10,
    bevelEnabled: false,
    curveSegments: 20,
  });
  rimGeom.rotateX(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeom, goldTrimMat);
  rim.position.set(0, 20, 0);
  group.add(rim);

  // Train sits along X axis: front at -X, carriage at +X
  // 2. Locomotive boiler cylinder (green)
  const boiler = new THREE.Mesh(new THREE.CylinderGeometry(185, 185, 420, 28), greenBodyMat);
  boiler.rotation.z = Math.PI / 2;
  boiler.position.set(-340, 330, 0);
  group.add(boiler);

  // Brass boiler strap bands
  for (const bx of [-535, -390, -230]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(188, 13, 10, 28), goldTrimMat);
    band.rotation.y = Math.PI / 2;
    band.position.set(bx, 330, 0);
    group.add(band);
  }

  // Front circular brass faceplate
  const facePlate = new THREE.Mesh(new THREE.CylinderGeometry(186, 186, 26, 28), goldTrimMat);
  facePlate.rotation.z = Math.PI / 2;
  facePlate.position.set(-552, 330, 0);
  group.add(facePlate);

  // Recessed inner green ring
  const faceInner = new THREE.Mesh(new THREE.CylinderGeometry(156, 156, 30, 24), greenBodyMat);
  faceInner.rotation.z = Math.PI / 2;
  faceInner.position.set(-554, 330, 0);
  group.add(faceInner);

  // Glowing 8-pointed Islamic star headlamp!
  const starOuterGeom = new THREE.ExtrudeGeometry(makeStarShape(128, 76, 8), {
    depth: 22,
    bevelEnabled: true,
    bevelThickness: 4,
    bevelSize: 4,
    bevelSegments: 1,
  });
  starOuterGeom.rotateY(-Math.PI / 2);
  const starFrame = new THREE.Mesh(starOuterGeom, goldTrimMat);
  starFrame.position.set(-566, 330, 0);
  group.add(starFrame);

  const starGlowGeom = new THREE.ExtrudeGeometry(makeStarShape(98, 58, 8), {
    depth: 18,
    bevelEnabled: false,
  });
  starGlowGeom.rotateY(-Math.PI / 2);
  const starGlow = new THREE.Mesh(starGlowGeom, glowMat);
  starGlow.position.set(-578, 330, 0);
  group.add(starGlow);

  // Dual brass side headlights
  for (const lz of [-185, 185]) {
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(48, 52, 70, 16), goldTrimMat);
    housing.rotation.z = Math.PI / 2;
    housing.position.set(-548, 225, lz);
    group.add(housing);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(38, 14, 10), glowMat);
    lens.position.set(-580, 225, lz);
    group.add(lens);
  }

  // Brass cowcatcher / front apron
  const apron = new THREE.Mesh(new THREE.CylinderGeometry(185, 225, 120, 16, 1, false, Math.PI * 0.5, Math.PI), goldTrimMat);
  apron.rotation.y = Math.PI;
  apron.position.set(-485, 134, 0);
  group.add(apron);

  // Smokestack chimney with flared brass cap
  const stackStem = new THREE.Mesh(new THREE.CylinderGeometry(64, 52, 130, 20), greenBodyMat);
  stackStem.position.set(-430, 560, 0);
  group.add(stackStem);
  const stackCap = new THREE.Mesh(new THREE.CylinderGeometry(86, 62, 46, 20), goldTrimMat);
  stackCap.position.set(-430, 636, 0);
  group.add(stackCap);

  // 3. Locomotive cab & chassis
  const locoChassis = new THREE.Mesh(new THREE.BoxGeometry(560, 96, 360), greenBodyMat);
  locoChassis.position.set(-280, 140, 0);
  group.add(locoChassis);

  const cabBack = new THREE.Mesh(new THREE.BoxGeometry(280, 260, 360), greenBodyMat);
  cabBack.position.set(-80, 300, 0);
  group.add(cabBack);

  // Gold side trim rails on cab
  for (const sz of [-184, 184]) {
    const trimBar = new THREE.Mesh(new THREE.BoxGeometry(290, 26, 14), goldTrimMat);
    trimBar.position.set(-80, 428, sz);
    group.add(trimBar);
    const lowerBar = new THREE.Mesh(new THREE.BoxGeometry(580, 24, 14), goldTrimMat);
    lowerBar.position.set(-275, 188, sz);
    group.add(lowerBar);
  }

  // 4. Cheerful Driver Character seated in cab!
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(122, 150, 245, 20), greenBodyMat);
  torso.position.set(-90, 525, 0);
  group.add(torso);

  // Burgundy embroidered vest wrap
  const vest = new THREE.Mesh(new THREE.CylinderGeometry(130, 158, 195, 20, 1, false, -0.5, Math.PI + 1.0), burgundyMat);
  vest.rotation.y = Math.PI / 2;
  vest.position.set(-85, 520, 0);
  group.add(vest);

  // Rounded cheerful head
  const head = new THREE.Mesh(new THREE.SphereGeometry(126, 22, 18), skinMat);
  head.scale.set(0.95, 1.05, 1.05);
  head.position.set(-95, 735, 0);
  group.add(head);

  // Rosy cheeks
  for (const cz of [-68, 68]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(42, 12, 10), cheekMat);
    cheek.position.set(-182, 718, cz);
    group.add(cheek);
  }

  // Friendly bulbous nose
  const nose = new THREE.Mesh(new THREE.SphereGeometry(34, 14, 12), cheekMat);
  nose.position.set(-212, 738, 0);
  group.add(nose);

  // Expressive eyes & eyebrows facing -X
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1a1412, roughness: 0.25, metalness: 0.05 });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xfbf8f2, roughness: 0.4, metalness: 0.0 });
  for (const ez of [-34, 34]) {
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(18, 10, 8), eyeWhiteMat);
    sclera.position.set(-206, 772, ez);
    group.add(sclera);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(10, 8, 8), eyeMat);
    pupil.position.set(-220, 772, ez);
    group.add(pupil);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(12, 10, 32), beardMat);
    brow.position.set(-208, 798, ez);
    brow.rotation.x = ez > 0 ? -0.18 : 0.18;
    group.add(brow);
  }

  // Cheerful smiling mouth arc
  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(42, 10, 8, 14, Math.PI),
    beardMat
  );
  smile.position.set(-202, 706, 0);
  smile.rotation.y = Math.PI / 2;
  smile.rotation.x = Math.PI;
  group.add(smile);

  // Little beard/goatee
  const beard = new THREE.Mesh(new THREE.ConeGeometry(34, 58, 12), beardMat);
  beard.rotation.x = Math.PI;
  beard.rotation.z = 0.25;
  beard.position.set(-196, 650, 0);
  group.add(beard);

  // Burgundy floppy cap
  const capBand = new THREE.Mesh(new THREE.TorusGeometry(114, 24, 10, 22), burgundyMat);
  capBand.rotation.x = Math.PI / 2 - 0.15;
  capBand.position.set(-88, 815, 0);
  group.add(capBand);

  const capDome = new THREE.Mesh(new THREE.SphereGeometry(118, 20, 14), burgundyMat);
  capDome.scale.set(1.12, 0.72, 1.02);
  capDome.position.set(-64, 855, 0);
  group.add(capDome);

  // Driver arms reaching to steering wheel
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(36, 44, 195, 12), greenBodyMat);
    arm.position.set(-190, 560, side * 126);
    arm.rotation.z = 0.92;
    arm.rotation.x = -side * 0.25;
    group.add(arm);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(38, 10, 8, 16), goldTrimMat);
    cuff.position.set(-245, 596, side * 112);
    cuff.rotation.y = Math.PI / 2;
    group.add(cuff);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(36, 12, 10), skinMat);
    hand.position.set(-265, 608, side * 102);
    group.add(hand);
  }

  // Spoked golden steering wheel
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(112, 18, 12, 24), goldTrimMat);
  wheelRim.position.set(-270, 565, 0);
  wheelRim.rotation.y = Math.PI / 2;
  wheelRim.rotation.z = -0.35;
  group.add(wheelRim);

  const wheelHub = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 36, 14), goldTrimMat);
  wheelHub.position.set(-270, 565, 0);
  wheelHub.rotation.z = Math.PI / 2 - 0.35;
  group.add(wheelHub);

  // 5. Passenger Bench Carriage (+X side)
  const coupler = new THREE.Mesh(new THREE.BoxGeometry(100, 44, 90), goldTrimMat);
  coupler.position.set(85, 145, 0);
  group.add(coupler);

  const carriageBase = new THREE.Mesh(new THREE.BoxGeometry(410, 125, 360), greenBodyMat);
  carriageBase.position.set(325, 152, 0);
  group.add(carriageBase);

  const carriageTrim = new THREE.Mesh(new THREE.BoxGeometry(424, 24, 376), goldTrimMat);
  carriageTrim.position.set(325, 214, 0);
  group.add(carriageTrim);

  // Red tufted bench seat cushion
  const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(360, 68, 310), leatherRedMat);
  seatCushion.position.set(325, 250, 0);
  group.add(seatCushion);

  // Curved backrest wall (gold outer shell + tufted burgundy cushions)
  const backWallOuter = new THREE.Mesh(new THREE.BoxGeometry(410, 225, 48), goldTrimMat);
  backWallOuter.position.set(325, 336, -158);
  group.add(backWallOuter);

  const backWallInner = new THREE.Mesh(new THREE.BoxGeometry(360, 200, 54), leatherRedMat);
  backWallInner.position.set(325, 336, -142);
  group.add(backWallInner);

  // Side armrests of bench
  for (const ax of [130, 520]) {
    const armSide = new THREE.Mesh(new THREE.BoxGeometry(38, 175, 340), greenBodyMat);
    armSide.position.set(ax, 305, 0);
    group.add(armSide);
    const armCap = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 346, 12), goldTrimMat);
    armCap.rotation.x = Math.PI / 2;
    armCap.position.set(ax, 392, 0);
    group.add(armCap);
  }

  // 6. Spoked red & gold wheels on both sides
  const wheelXs = [-340, -100, 385];
  for (const wx of wheelXs) {
    for (const wz of [-195, 195]) {
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(96, 96, 36, 22), goldTrimMat);
      tire.rotation.x = Math.PI / 2;
      tire.position.set(wx, 170, wz);
      group.add(tire);
      const hubDisc = new THREE.Mesh(new THREE.CylinderGeometry(76, 76, 40, 18), burgundyMat);
      hubDisc.rotation.x = Math.PI / 2;
      hubDisc.position.set(wx, 170, wz);
      group.add(hubDisc);
      const centerCap = new THREE.Mesh(new THREE.CylinderGeometry(22, 22, 46, 12), goldTrimMat);
      centerCap.rotation.x = Math.PI / 2;
      centerCap.position.set(wx, 170, wz);
      group.add(centerCap);
    }
  }

  // Horizontal connecting rods between front locomotive wheels
  for (const rz of [-220, 220]) {
    const rod = new THREE.Mesh(new THREE.BoxGeometry(265, 22, 16), goldTrimMat);
    rod.position.set(-220, 170, rz);
    group.add(rod);
  }

  return group;
}

/**
 * Hollow double-walled classical amphora vase (great for showing inner contour holes!).
 */
function buildHollowVase(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ClassicHollowVase';
  const mat = new THREE.MeshStandardMaterial({ color: 0xc5a882, roughness: 0.58, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x136355, roughness: 0.35, metalness: 0.1 });

  // Outer + inner lathe profile (creates real wall thickness with interior cavity!)
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(130, 0),
    new THREE.Vector2(142, 30),
    new THREE.Vector2(105, 70),
    new THREE.Vector2(165, 190),
    new THREE.Vector2(215, 340),
    new THREE.Vector2(190, 480),
    new THREE.Vector2(115, 590),
    new THREE.Vector2(105, 680),
    new THREE.Vector2(150, 745),
    new THREE.Vector2(145, 760),
    // Inner wall going back down
    new THREE.Vector2(112, 740),
    new THREE.Vector2(78, 675),
    new THREE.Vector2(82, 585),
    new THREE.Vector2(150, 470),
    new THREE.Vector2(170, 340),
    new THREE.Vector2(128, 195),
    new THREE.Vector2(72, 65),
    new THREE.Vector2(0.01, 48),
  ];

  const geom = new THREE.LatheGeometry(pts, 32);
  const vase = new THREE.Mesh(geom, mat);
  group.add(vase);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(132, 16, 12, 32), rimMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 752;
  group.add(ring);

  return group;
}

/**
 * Ramadan Crescent Moon & 8-pointed Star sculpture on a stepped pedestal.
 */
function buildCrescentLantern(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'CrescentLantern';
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xc99632, roughness: 0.28, metalness: 0.78 });
  const tealMat = new THREE.MeshStandardMaterial({ color: 0x136355, roughness: 0.55, metalness: 0.1 });

  // Stepped hexagonal base
  const base1 = new THREE.Mesh(new THREE.CylinderGeometry(240, 260, 60, 8), tealMat);
  base1.position.y = 30;
  group.add(base1);
  const base2 = new THREE.Mesh(new THREE.CylinderGeometry(185, 200, 45, 8), goldMat);
  base2.position.y = 82;
  group.add(base2);

  // Crescent shape
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 280, -Math.PI * 0.72, Math.PI * 0.72, false);
  shape.absarc(95, 0, 225, Math.PI * 0.65, -Math.PI * 0.65, true);
  shape.closePath();

  const crescentGeom = new THREE.ExtrudeGeometry(shape, {
    depth: 90,
    bevelEnabled: true,
    bevelThickness: 12,
    bevelSize: 10,
    bevelSegments: 2,
    curveSegments: 32,
  });
  crescentGeom.translate(0, 0, -45);
  const crescent = new THREE.Mesh(crescentGeom, goldMat);
  crescent.position.set(10, 400, 0);
  crescent.rotation.z = 0.22;
  group.add(crescent);

  // Floating 8-pointed star inside crescent
  const starGeom = new THREE.ExtrudeGeometry(makeStarShape(90, 48, 8), {
    depth: 72,
    bevelEnabled: true,
    bevelThickness: 8,
    bevelSize: 6,
    bevelSegments: 1,
  });
  starGeom.translate(0, 0, -36);
  const star = new THREE.Mesh(starGeom, tealMat);
  star.position.set(-70, 435, 0);
  group.add(star);

  return group;
}

/**
 * Islamic pointed arch gateway with recessed cutout opening (classic CNC foam/MDF prop!).
 */
function buildArchMonument(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'IslamicArchPortal';
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xd9cbb5, roughness: 0.78, metalness: 0.03 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x136355, roughness: 0.48, metalness: 0.12 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xb98525, roughness: 0.3, metalness: 0.75 });

  // Outer portal frame with pointed Islamic arch hole
  const shape = new THREE.Shape();
  shape.moveTo(-360, 0);
  shape.lineTo(360, 0);
  shape.lineTo(360, 740);
  shape.lineTo(-360, 740);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-210, 0);
  hole.lineTo(210, 0);
  hole.lineTo(210, 410);
  hole.quadraticCurveTo(210, 560, 0, 640);
  hole.quadraticCurveTo(-210, 560, -210, 410);
  hole.closePath();
  shape.holes.push(hole);

  const archGeom = new THREE.ExtrudeGeometry(shape, {
    depth: 180,
    bevelEnabled: true,
    bevelThickness: 10,
    bevelSize: 10,
    bevelSegments: 2,
    curveSegments: 24,
  });
  archGeom.translate(0, 0, -90);
  const arch = new THREE.Mesh(archGeom, stoneMat);
  arch.position.y = 40;
  group.add(arch);

  // Base step plinth
  const base = new THREE.Mesh(new THREE.BoxGeometry(820, 46, 260), trimMat);
  base.position.y = 23;
  group.add(base);

  // Stepped top cornice
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(800, 42, 240), trimMat);
  cornice.position.y = 805;
  group.add(cornice);

  // Gold medallion above arch
  const crown = new THREE.Mesh(new THREE.ExtrudeGeometry(makeStarShape(46, 24, 8), { depth: 24, bevelEnabled: false }), goldMat);
  crown.position.set(0, 720, 96);
  group.add(crown);

  return group;
}

export function buildProceduralModel(modelId: BuiltinModelId): BuiltModel {
  let group: THREE.Group;
  let defaultSizeMm: { x: number; y: number; z: number };

  switch (modelId) {
    case 'ramadan_train':
      group = buildRamadanTrain();
      defaultSizeMm = { x: 1400, y: 980, z: 720 };
      break;
    case 'vase':
      group = buildHollowVase();
      defaultSizeMm = { x: 460, y: 800, z: 460 };
      break;
    case 'crescent_lantern':
      group = buildCrescentLantern();
      defaultSizeMm = { x: 640, y: 820, z: 320 };
      break;
    case 'arch_monument':
      group = buildArchMonument();
      defaultSizeMm = { x: 840, y: 850, z: 280 };
      break;
  }

  // Ground to Y=0 and center X/Z
  const box = new THREE.Box3().setFromObject(group);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  group.position.set(-center.x, -box.min.y, -center.z);
  const wrapper = new THREE.Group();
  wrapper.add(group);
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  // Keep raw normalized triangles before user scaling
  wrapper.updateMatrixWorld(true);
  const triangles = extractTrianglesFromGroup(wrapper);
  void maxDim;

  return { group: wrapper, defaultSizeMm, triangles };
}

export function disposeObject3D(obj: THREE.Object3D) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.LineSegments) {
      child.geometry?.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m) m.dispose();
      }
    } else if (child instanceof THREE.Sprite) {
      const mat = child.material as THREE.SpriteMaterial | undefined;
      if (mat) {
        mat.map?.dispose();
        mat.dispose();
      }
    }
  });
}
