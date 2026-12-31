// The Milestone 1 city block as plain data. Physics builds colliders from it and
// rendering builds meshes from it, so the two can't drift apart.
import { SIGNS } from '../data/signs.ts';
import { createRandom } from '../sim/random.ts';

export const ROAD_WIDTH = 15;
export const KERB_HEIGHT = 0.13;
export const FLOOR_HEIGHT = 3.2;
const SIDEWALK = 4;
const LOT_DEPTH = 13;

/** Road centre lines. Two run along z at x = ±ROAD_X, two along x at z = ±ROAD_Z. */
export const ROAD_X = 69.5;
export const ROAD_Z = 47.5;
export const END_X = 126;
export const END_Z = 104;

/** The open yard inside the block. */
export const YARD = { minX: 4, maxX: 62, minZ: -40, maxZ: 40 };

export interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }
export interface Building {
  x: number; z: number; width: number; depth: number; height: number;
  /** Direction the shop front faces, as a rotation around y. */
  front: number;
  /** 0 plaster, 1 brick, 2 concrete. */
  style: number;
  seed: number;
}
export interface Sign {
  x: number; y: number; z: number;
  /** Direction the sign faces, as a rotation around y. */
  turn: number;
  width: number; height: number;
  sign: number;
  /** Boards sit flat above a shop. Blades stick out over the pavement. */
  kind: 'board' | 'blade';
}
export interface Lamp { x: number; z: number; /** Points from the pole to the road. */ turn: number }
export interface Fixture { x: number; z: number; turn: number }
export type LooseKind = 'cone' | 'crate' | 'bin';
export interface Loose { kind: LooseKind; x: number; y: number; z: number; turn: number }

export interface BlockLayout {
  pavements: Rect[];
  buildings: Building[];
  signs: Sign[];
  lamps: Lamp[];
  parkedCars: Fixture[];
  barriers: Fixture[];
  utilityBoxes: Fixture[];
  walls: Rect[];
  ramp: { x: number; z: number; width: number; length: number; height: number };
  loose: Loose[];
  spawn: { x: number; z: number; turn: number };
}

/** Half sizes for physics, and the weight in kg. */
export const LOOSE_BODIES: Record<LooseKind, { half: [number, number, number]; mass: number }> = {
  cone: { half: [0.17, 0.35, 0.17], mass: 4 },
  crate: { half: [0.4, 0.32, 0.4], mass: 14 },
  bin: { half: [0.28, 0.45, 0.28], mass: 18 },
};

export const LAMP_HEIGHT = 7.2;
export const WALL_HEIGHT = 1.1;

export function createBlock(seed: number): BlockLayout {
  const random = createRandom(seed);
  const buildings: Building[] = [];
  const signs: Sign[] = [];

  const half = ROAD_WIDTH / 2;
  const spansX = [[-END_X, -ROAD_X - half], [-ROAD_X + half, ROAD_X - half], [ROAD_X + half, END_X]] as const;
  const spansZ = [[-END_Z, -ROAD_Z - half], [-ROAD_Z + half, ROAD_Z - half], [ROAD_Z + half, END_Z]] as const;
  const pavements: Rect[] = [];

  /** Adds one building plus the shop boards and blade signs on its street side. */
  const addLot = (x: number, z: number, width: number, depth: number, nx: number, nz: number) => {
    const floors = 3 + Math.floor(random() * 5) + (random() < 0.15 ? 3 : 0);
    const height = floors * FLOOR_HEIGHT + 0.9;
    const turn = Math.atan2(nx, nz);
    buildings.push({ x, z, width, depth, height, front: turn, style: Math.floor(random() * 3), seed: random() });

    const along = nx !== 0 ? depth : width;
    const front = nx !== 0 ? width / 2 : depth / 2;
    const at = (offset: number, out: number) => ({
      x: x + nx * (front + out) + (nx !== 0 ? 0 : offset),
      z: z + nz * (front + out) + (nx !== 0 ? offset : 0),
    });
    if (random() < 0.82) {
      const boardWidth = Math.min(along - 1.2, 4 + random() * 4);
      signs.push({
        ...at((random() - 0.5) * (along - boardWidth - 0.6), 0.14), y: 3.45, turn,
        width: boardWidth, height: 0.95, sign: Math.floor(random() * SIGNS.length), kind: 'board',
      });
    }
    if (random() < 0.62) {
      const bladeHeight = 2 + random() * 2.6;
      signs.push({
        ...at((random() - 0.5) * (along - 2), 0.85), y: 5 + bladeHeight / 2 + random() * (height * 0.25), turn: turn + Math.PI / 2,
        width: 1.05, height: bladeHeight, sign: Math.floor(random() * SIGNS.length), kind: 'blade',
      });
    }
  };

  /** Lines one street edge with buildings of varying width. */
  const fillEdge = (from: number, to: number, place: (centre: number, width: number) => void) => {
    let at = from;
    while (to - at > 5) {
      let width = 8.5 + random() * 6.5;
      if (to - at - width < 7) width = to - at;
      place(at + width / 2, width - 0.05);
      at += width;
    }
  };

  spansX.forEach(([minX, maxX], ix) => spansZ.forEach(([minZ, maxZ], iz) => {
    const isCore = ix === 1 && iz === 1;
    const cellMaxX = isCore ? YARD.minX : maxX;
    pavements.push({ minX, maxX: cellMaxX, minZ, maxZ });

    const x0 = minX + (ix > 0 ? SIDEWALK : 0);
    const x1 = cellMaxX - (ix < 2 ? (isCore ? 1.5 : SIDEWALK) : 0);
    const z0 = minZ + (iz > 0 ? SIDEWALK : 0);
    const z1 = maxZ - (iz < 2 ? SIDEWALK : 0);
    const d = LOT_DEPTH;
    if (iz > 0) fillEdge(x0, x1, (c, w) => addLot(c, z0 + d / 2, w, d, 0, -1));
    if (iz < 2) fillEdge(x0, x1, (c, w) => addLot(c, z1 - d / 2, w, d, 0, 1));
    const zFrom = z0 + (iz > 0 ? d : 0);
    const zTo = z1 - (iz < 2 ? d : 0);
    if (ix > 0) fillEdge(zFrom, zTo, (c, w) => addLot(x0 + d / 2, c, d, w, -1, 0));
    if (ix < 2) fillEdge(zFrom, zTo, (c, w) => addLot(x1 - d / 2, c, d, w, 1, 0));
  }));

  // Close each road end with a barrier line and a building across the view.
  const barriers: Fixture[] = [];
  for (const sign of [-1, 1]) {
    for (const s of [-1, 1]) {
      addLot(sign * (END_X + 5), s * ROAD_Z, 10, ROAD_WIDTH + 2 * SIDEWALK, -sign, 0);
      addLot(s * ROAD_X, sign * (END_Z + 5), ROAD_WIDTH + 2 * SIDEWALK, 10, 0, -sign);
      for (let i = 0; i < 8; i++) {
        const across = (i - 3.5) * 1.8;
        barriers.push({ x: sign * (END_X - 14), z: s * ROAD_Z + across, turn: Math.PI / 2 });
        barriers.push({ x: s * ROAD_X + across, z: sign * (END_Z - 14), turn: 0 });
      }
    }
  }

  // Street lamps on both sides, offset so the pools of light alternate.
  const lamps: Lamp[] = [];
  const kerb = half + 0.7;
  for (const s of [-1, 1]) {
    for (let x = -108; x <= 108; x += 27) {
      if (Math.abs(Math.abs(x) - ROAD_X) < half + 3) continue;
      lamps.push({ x, z: s * (ROAD_Z + kerb), turn: s > 0 ? Math.PI : 0 });
    }
    for (let z = -81; z <= 81; z += 27) {
      if (Math.abs(Math.abs(z) - ROAD_Z) < half + 3) continue;
      lamps.push({ x: s * (ROAD_X + kerb), z, turn: s > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
  }
  // Lamps around the edge of the yard.
  lamps.push(
    { x: YARD.minX + 0.9, z: -22, turn: Math.PI / 2 }, { x: YARD.minX + 0.9, z: 22, turn: Math.PI / 2 },
    { x: 46, z: YARD.minZ + 0.9, turn: 0 }, { x: 46, z: YARD.maxZ - 0.9, turn: Math.PI },
    { x: 16, z: YARD.minZ + 0.9, turn: 0 }, { x: 16, z: YARD.maxZ - 0.9, turn: Math.PI },
  );

  // The yard is walled, with wide gaps onto three streets.
  const wall = 0.15;
  const walls: Rect[] = [
    { minX: YARD.maxX - wall * 2, maxX: YARD.maxX, minZ: YARD.minZ, maxZ: -10 },
    { minX: YARD.maxX - wall * 2, maxX: YARD.maxX, minZ: 10, maxZ: YARD.maxZ },
    { minX: YARD.minX, maxX: 22, minZ: YARD.minZ, maxZ: YARD.minZ + wall * 2 },
    { minX: 40, maxX: YARD.maxX, minZ: YARD.minZ, maxZ: YARD.minZ + wall * 2 },
    { minX: YARD.minX, maxX: 22, minZ: YARD.maxZ - wall * 2, maxZ: YARD.maxZ },
    { minX: 40, maxX: YARD.maxX, minZ: YARD.maxZ - wall * 2, maxZ: YARD.maxZ },
  ];

  const parkedCars: Fixture[] = [
    { x: 8.2, z: -31, turn: Math.PI / 2 }, { x: 8.2, z: -27.8, turn: Math.PI / 2 }, { x: 8.2, z: 30, turn: -Math.PI / 2 },
  ];
  for (const [x, z, turn] of [
    [-30, 1, 0], [-12, 1, 0], [22, -1, 0], [-45, -1, 0], [96, 1, 0], [-98, -1, 0],
  ] as const) {
    parkedCars.push({ x, z: z * (ROAD_Z + half - 1.25), turn: turn + Math.PI / 2 });
  }
  for (const [side, z] of [[1, 18], [1, -24], [-1, 4], [-1, -20], [1, 82], [-1, -80]] as const) {
    parkedCars.push({ x: side * (ROAD_X + half - 1.25), z, turn: 0 });
  }

  const utilityBoxes: Fixture[] = [];
  for (let i = 0; i < 14; i++) {
    const s = random() < 0.5 ? -1 : 1;
    const x = -56 + random() * 112;
    if (random() < 0.5) utilityBoxes.push({ x, z: s * (ROAD_Z + half + SIDEWALK - 0.35), turn: s > 0 ? Math.PI : 0 });
    else utilityBoxes.push({ x: s * (ROAD_X + half + SIDEWALK - 0.35), z: x * 0.6, turn: s > 0 ? -Math.PI / 2 : Math.PI / 2 });
  }

  const loose: Loose[] = [];
  for (let i = 0; i < 7; i++) loose.push({ kind: 'cone', x: 50, y: 0.35, z: -27 + i * 9, turn: 0 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    loose.push({ kind: 'cone', x: 29 + Math.cos(a) * 3.2, y: 0.35, z: 16 + Math.sin(a) * 3.2, turn: 0 });
  }
  for (let level = 0; level < 3; level++) {
    for (let i = 0; i < 4 - level; i++) {
      loose.push({ kind: 'crate', x: 24 + (i + level / 2) * 0.86, y: 0.33 + level * 0.65, z: -33.5, turn: 0 });
    }
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      loose.push({ kind: 'bin', x: -50 + i * 21 + random() * 5, y: KERB_HEIGHT + 0.46, z: s * (ROAD_Z + half + 1.6), turn: random() * 3 });
    }
  }

  return {
    pavements, buildings, signs, lamps, parkedCars, barriers, utilityBoxes, walls, loose,
    ramp: { x: 29, z: -10, width: 5, length: 8.5, height: 1.45 },
    // Traffic keeps left, as it would in the Himalaya.
    spawn: { x: -ROAD_X - 3.2, z: 34, turn: 0 },
  };
}
