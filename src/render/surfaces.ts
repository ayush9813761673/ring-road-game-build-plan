import * as THREE from 'three/webgpu';
import {
  Fn, abs, attribute, cameraPosition, color, exp, float, floor, fract, hash, max, min, mix, mx_noise_float, normalGeometry,
  normalMap, normalWorldGeometry, positionWorld, sin, smoothstep, step, texture, time, transformNormalToView, vec2, vec3,
} from 'three/tsl';
import { FLOOR_HEIGHT, KERB_HEIGHT, ROAD_WIDTH, ROAD_X, ROAD_Z, YARD } from '../world/block.ts';
import type { Assets } from './assets.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

const HALF_ROAD = ROAD_WIDTH / 2;

const hash2 = (p: Vec2): Float => fract(sin(p.dot(vec2(127.1, 311.7))).mul(43758.5453));

/** Expanding rings where raindrops land. Returns the slope of the water surface. */
const ripples = Fn(([at]: [Vec2]) => {
  const slope = vec2(0, 0).toVar();
  for (const [scale, speed, seed] of [[2.6, 1.5, 3], [4.3, 1.9, 41]] as const) {
    const p = at.mul(scale).add(seed);
    const cell = floor(p);
    const life = time.mul(speed).add(hash2(cell).mul(7));
    const cycle = floor(life);
    const age = fract(life);
    const centre = vec2(hash2(cell.add(cycle.mul(1.7))), hash2(cell.add(cycle.mul(2.3)).add(9))).mul(0.4).add(0.3);
    const offset = fract(p).sub(centre);
    const distance = offset.length().max(0.001);
    // The ring stays inside its cell, so neighbouring cells never need sampling.
    const ring = distance.sub(age.mul(0.3)).mul(34);
    const wave = sin(ring).mul(exp(ring.mul(ring).mul(-0.12))).mul(age.oneMinus().pow(2));
    slope.addAssign(offset.div(distance).mul(wave));
  }
  return slope;
});

/** How much standing water there is: 0 damp, 1 a mirror. */
const puddles = (p: Vec2): Float => smoothstep(
  0.02, 0.3, mx_noise_float(p.mul(0.13)).add(mx_noise_float(p.mul(0.55)).mul(0.35)).add(0.02),
);

/** Turns a flat-ground slope (x east, y south) into a view-space normal. */
const groundNormal = (slope: Vec2) => transformNormalToView(vec3(slope.x, 1, slope.y).normalize());

/** Road paint, as [amount of white, amount of yellow]. */
const roadPaint = Fn(([p]: [Vec2]) => {
  const line = (at: Float, centre: number, half: number) => smoothstep(half + 0.02, half - 0.02, abs(at.sub(centre)));
  const white = float(0).toVar();
  const yellow = float(0).toVar();
  /** One road pair: `across` runs over the road, `along` runs down it. */
  const road = (across: Float, along: Float, centre: number, crossing: number) => {
    const offset = abs(abs(across).sub(centre));
    const fromJunction = abs(abs(along).sub(crossing)).sub(HALF_ROAD);
    const open = step(4.6, fromJunction);
    const dash = step(fract(along.div(6)), 0.5);
    yellow.assign(max(yellow, line(offset, 0.12, 0.05).mul(open)));
    white.assign(max(white, line(offset, HALF_ROAD / 2, 0.06).mul(dash).mul(open)));
    white.assign(max(white, line(offset, HALF_ROAD - 0.35, 0.05).mul(open)));
    // Zebra crossing and stop line before each junction.
    const zebra = step(fract(across.div(1.1)), 0.5).mul(step(1, fromJunction)).mul(step(fromJunction, 3.6));
    white.assign(max(white, zebra.mul(step(offset, HALF_ROAD - 0.4))));
    white.assign(max(white, line(fromJunction, 4.35, 0.16).mul(step(offset, HALF_ROAD - 0.4))));
  };
  road(p.x as Float, p.y as Float, ROAD_X, ROAD_Z);
  road(p.y as Float, p.x as Float, ROAD_Z, ROAD_X);
  return vec2(white, yellow);
});

/** Parking bays along the yard's west side, and a practice circle. */
const yardPaint = Fn(([p]: [Vec2]) => {
  const bays = step(YARD.minX + 1.5, p.x).mul(step(p.x, YARD.minX + 6.8)).mul(step(14, abs(p.y)))
    .mul(smoothstep(0.07, 0.04, abs(fract(p.y.div(3.1)).sub(0.5)).mul(3.1)));
  const circle = p.sub(vec2(29, 16)).length();
  const ring = max(smoothstep(0.09, 0.05, abs(circle.sub(3.2))), smoothstep(0.09, 0.05, abs(circle.sub(9))));
  return max(bays, ring);
});

export function roadMaterial({ asphalt }: Assets): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionWorld.xz as Vec2;
  const at = vec2(p.x, p.y.negate()).div(3); // the scan covers 3 m x 3 m
  const near = smoothstep(38, 12, positionWorld.distance(cameraPosition));
  const inYard = step(YARD.minX, p.x).mul(step(p.x, YARD.maxX)).mul(step(abs(p.y), YARD.maxZ));
  const water = puddles(p).toVar();

  const wear = smoothstep(-0.45, 0.25, mx_noise_float(p.mul(2.1))).mul(0.75);
  const road = roadPaint(p).mul(inYard.oneMinus()).mul(wear).toVar();
  const bays = yardPaint(p).mul(inYard).mul(wear);
  const tar = texture(asphalt.diffuse, at).rgb.mul(mix(float(0.62), float(0.3), water));
  const marked = mix(mix(tar, color(0xa8a496), max(road.x, bays)), color(0xb07a1c), road.y);
  material.colorNode = marked.mul(mix(float(1), float(0.7), water));

  material.roughnessNode = mix(texture(asphalt.rough, at).g.mul(0.42).add(0.06), float(0.035), water);
  const grain = texture(asphalt.normal, at).xy.mul(2).sub(1).mul(mix(float(0.75), float(0.04), water));
  const rings = ripples(p).mul(near).mul(mix(float(0.05), float(0.22), water));
  material.normalNode = groundNormal(vec2(grain.x, grain.y.negate()).add(rings));
  return material;
}

export function pavingMaterial({ paving }: Assets): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const p = positionWorld.xz as Vec2;
  const at = vec2(p.x, p.y.negate()).div(2.4);
  const water = puddles(p.add(71)).mul(0.8).toVar();
  const isTop = smoothstep(0.5, 0.9, normalWorldGeometry.y);
  // Kerb stones: a pale edge with alternating yellow and black paint near the junctions.
  const nearJunction = step(abs(abs(p.x).sub(ROAD_X)), HALF_ROAD + 7).mul(step(abs(abs(p.y).sub(ROAD_Z)), HALF_ROAD + 7));
  const stripe = step(fract(p.x.add(p.y).div(1.6)), 0.5);
  const kerb = mix(color(0x55534e), mix(color(0x8a6414), color(0x101010), stripe), nearJunction);
  const slab = texture(paving.diffuse, at).rgb.mul(mix(float(0.55), float(0.3), water));
  material.colorNode = mix(kerb, slab, isTop);
  material.roughnessNode = mix(float(0.42), float(0.08), water.mul(isTop));
  const grain = texture(paving.normal, at).xy.mul(2).sub(1).mul(mix(float(0.8), float(0.12), water));
  material.normalNode = mix(
    transformNormalToView(normalGeometry), groundNormal(vec2(grain.x, grain.y.negate())), isTop,
  ).normalize();
  return material;
}

/**
 * All facades in one material. Geometry supplies metres along and up the wall;
 * the shader draws windows, shutters and shop interiors with real depth.
 */
export function facadeMaterial({ walls }: Assets): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  // wall: metres along, metres up, wall width, building height. look: style, seed, faces the street.
  const wall = attribute<'vec4'>('wall', 'vec4');
  const look = attribute<'vec3'>('look', 'vec3');
  const seed = look.y as Float;
  const isRoof = step(0.5, normalWorldGeometry.y).toVar();

  const columns = max(floor(wall.z.div(3.1).add(0.5)), 1);
  const cellWidth = wall.z.div(columns).toVar();
  const isShop = step(wall.y, FLOOR_HEIGHT).toVar();
  const cell = vec2(floor(wall.x.div(cellWidth)), floor(wall.y.div(FLOOR_HEIGHT))).toVar();
  const chance = (salt: number): Float => hash(cell.x.mul(17).add(cell.y.mul(131)).add(seed.mul(9973)).add(salt));
  const roll = chance(1).toVar();
  const inCell = vec2(wall.x.sub(cell.x.mul(cellWidth)), wall.y.sub(cell.y.mul(FLOOR_HEIGHT))).toVar();

  // The opening in each cell: a window upstairs, a shop front or shutter below.
  const margin = mix(cellWidth.mul(0.24), float(0.16), isShop);
  const sill = mix(float(0.95), float(0.12), isShop);
  const head = mix(float(2.5), float(2.75), isShop);
  const size = vec2(cellWidth.sub(margin.mul(2)), head.sub(sill)).toVar();
  const at = inCell.sub(vec2(margin, sill)).toVar();
  const inside = step(0, at.x).mul(step(at.x, size.x)).mul(step(0, at.y)).mul(step(at.y, size.y));
  const belowRoof = step(wall.y, wall.w.sub(1.1));
  const facesStreet = look.z as Float;
  const opening = inside.mul(belowRoof).mul(isRoof.oneMinus()).mul(max(isShop.oneMinus(), facesStreet)).toVar();
  const shutter = opening.mul(isShop).mul(step(0.5, roll)).toVar();
  const edge = min(min(at.x, size.x.sub(at.x)), min(at.y, size.y.sub(at.y)));
  const mullion = smoothstep(0.035, 0.02, abs(at.x.sub(size.x.mul(0.5))));
  const frame = opening.mul(max(smoothstep(0.07, 0.05, edge), mullion)).mul(shutter.oneMinus()).toVar();
  const glass = opening.mul(shutter.oneMinus()).mul(frame.oneMinus()).toVar();

  // Interior: follow the view ray into a box behind the glass and shade the wall it hits.
  const normal = normalWorldGeometry;
  const view = positionWorld.sub(cameraPosition).normalize();
  const ray = vec3(view.dot(vec3(normal.z, 0, normal.x.negate())), view.y, view.dot(normal).negate().max(0.02)).toVar();
  const depth = mix(float(1.4), float(3.4), isShop);
  const reach = (axis: Float, position: Float, span: Float): Float =>
    mix(position, span.sub(position), step(0, axis)).div(abs(axis).max(0.001));
  const toSide = reach(ray.x as Float, at.x as Float, size.x as Float);
  const toFlat = reach(ray.y as Float, at.y as Float, size.y as Float);
  const toBack = depth.div(ray.z);
  const travel = min(min(toSide, toFlat), toBack).toVar();
  const hit = vec3(at, 0).add(ray.mul(travel)).toVar();
  const isBack = step(toBack, travel.add(0.001));
  const isFlat = step(toFlat, travel.add(0.001)).mul(isBack.oneMinus());
  const isCeiling = isFlat.mul(step(0, ray.y));
  // Shelves of goods on the back and side walls.
  const shelfAt = vec2(mix(hit.z, hit.x, isBack), hit.y);
  const row = floor(shelfAt.y.div(0.42));
  const goods = hash(floor(shelfAt.x.mul(9)).add(row.mul(57)).add(seed.mul(911)).add(cell.x.mul(13)));
  // Goods come in runs of one colour, stand at different heights and leave gaps.
  const run = hash(floor(shelfAt.x.mul(1.7).add(row.mul(0.37))).add(row.mul(23)).add(seed.mul(577)).add(cell.x.mul(7)));
  const tall = step(fract(shelfAt.y.div(0.42)), goods.mul(0.35).add(0.45)).mul(step(shelfAt.y, 2.05)).mul(step(0.12, goods));
  const hue = mix(vec3(0.5, 0.3, 0.16), mix(vec3(0.2, 0.32, 0.3), vec3(0.62, 0.2, 0.12), step(0.7, run)), step(0.4, run));
  const wares = mix(vec3(0.2, 0.15, 0.11), hue.mul(goods.mul(0.7).add(0.55)), tall);
  const plain = vec3(0.62, 0.55, 0.46);
  const surface = mix(mix(mix(plain, wares, isShop), vec3(0.28, 0.23, 0.19), isFlat), vec3(1.7, 1.6, 1.4), isCeiling);
  const falloff = mix(float(1), float(0.45), hit.z.div(depth));

  const isLit = mix(step(0.68, roll), float(1), isShop).toVar();
  const tint = mix(color(0xffb364), mix(color(0xcfe4ff), color(0xff7fc0), step(0.94, chance(3))), step(0.7, chance(2)));
  const curtain = mix(float(1), float(0.4), isShop.oneMinus().mul(step(0.4, chance(4))));
  const interior = (surface as Vec3).mul(tint).mul(falloff).mul(isLit).mul(curtain).mul(mix(float(0.75), float(1.5), isShop));
  material.emissiveNode = interior.mul(glass);

  // Solid parts: plaster, brick or concrete, stained under the windows and at street level.
  // Rounded, because an interpolated 0.9999 would pick the wrong layer.
  const layer = floor(mix(look.x, float(3), shutter).add(0.5));
  const scale = mix(float(0.42), float(0.5), shutter);
  const sample = wall.xy.mul(scale);
  const palettes = [0xc7b299, 0x7fa39b, 0xb98a6a, 0x9c8fa8, 0xa8a48c, 0xb06a55];
  const pick = floor(seed.mul(palettes.length));
  let paint: Vec3 = color(palettes[0]!) as unknown as Vec3;
  palettes.forEach((value, i) => { if (i > 0) paint = mix(paint, color(value), step(i - 0.5, pick)) as Vec3; });
  const shutterPaint = mix(color(0x47687c), mix(color(0x7c4a3a), color(0x5a6b4a), step(0.5, chance(6))), step(0.45, chance(5)));
  const tone = mix(mix(vec3(1, 1, 1), paint.mul(1.25), step(look.x, 0.5)), shutterPaint.mul(1.5), shutter);
  const grime = smoothstep(-0.7, 0.6, mx_noise_float(vec2(wall.x.mul(1.3), wall.y.mul(0.22)).add(seed.mul(50))))
    .mul(smoothstep(0, 1.6, wall.y).mul(0.4).add(0.6));
  // The plaster scan is heavily stained, so soften it toward its average.
  const scan = texture(walls.diffuse, sample).depth(layer).rgb;
  const calm = mix(scan, vec3(0.58, 0.5, 0.42), step(layer, 0.5).mul(0.6));
  const solid = calm.mul(tone).mul(grime.mul(0.6).add(0.3)).mul(0.62);
  const panes = mix(solid, vec3(0.012, 0.015, 0.02), glass);
  const reveal = mix(float(1), float(0.4), opening.mul(shutter).mul(smoothstep(0.16, 0, size.y.sub(at.y))));
  material.colorNode = mix(mix(panes, vec3(0.045, 0.042, 0.04), frame).mul(reveal), vec3(0.03, 0.03, 0.032), isRoof);

  material.roughnessNode = mix(mix(float(0.62), float(0.34), shutter), float(0.07), glass);
  material.normalNode = normalMap(
    texture(walls.normal, sample).depth(layer) as never, vec2(mix(float(0.9), float(0.02), max(glass, isRoof))) as never,
  );
  return material;
}

/** Neon and lightbox signs. Every sign shares one atlas and one draw call. */
export function signMaterial(atlas: THREE.Texture): THREE.Material {
  const material = new THREE.MeshBasicNodeMaterial();
  // cell: atlas rectangle. sign: brightness, blade or board, seed.
  const cell = attribute<'vec4'>('cell', 'vec4');
  const info = attribute<'vec3'>('info', 'vec3');
  const face = attribute<'vec2'>('uv', 'vec2');
  const fromTop = mix(vec2(face.x, face.y.oneMinus()), vec2(face.y.oneMinus(), face.x.oneMinus()), info.y);
  const at = cell.xy.add(fromTop.mul(cell.zw));
  const isFace = step(0.5, abs(normalGeometry.z));
  // One sign in eight has a failing tube.
  const buzz = step(0.35, fract(sin(floor(time.mul(11).add(info.z.mul(99))).mul(12.9898)).mul(43758.5)));
  const steady = mix(float(1), buzz.mul(0.75).add(0.25), step(0.88, info.z));
  const light = texture(atlas, vec2(at.x, at.y.oneMinus())).rgb.mul(info.x).mul(steady);
  material.colorNode = mix(vec3(0.012, 0.012, 0.014), light, isFace);
  return material;
}

/** Builds one geometry for every building, with the data the facade shader needs. */
export function facadeGeometry(
  buildings: { x: number; z: number; width: number; depth: number; height: number; front: number; style: number; seed: number }[],
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const walls: number[] = [];
  const looks: number[] = [];
  const index: number[] = [];
  for (const b of buildings) {
    const hx = b.width / 2;
    const hz = b.depth / 2;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const span = nx !== 0 ? b.depth : b.width;
      const base = positions.length / 3;
      const facing = Math.sin(b.front) * nx + Math.cos(b.front) * nz > 0.5 ? 1 : 0;
      for (const [u, y] of [[0, 0], [span, 0], [span, b.height], [0, b.height]] as const) {
        // Along the wall to the viewer's right.
        const s = u - span / 2;
        positions.push(b.x + nx * hx + nz * s, y, b.z + nz * hz - nx * s);
        normals.push(nx, 0, nz);
        uvs.push(u, y);
        walls.push(u, y, span, b.height);
        looks.push(b.style, b.seed, facing);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const base = positions.length / 3;
    for (const [x, z] of [[-hx, hz], [hx, hz], [hx, -hz], [-hx, -hz]] as const) {
      positions.push(b.x + x, b.height - 0.7, b.z + z);
      normals.push(0, 1, 0);
      uvs.push(x, z);
      walls.push(0.05, b.height, 10, b.height);
      looks.push(b.style, b.seed, 0);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('wall', new THREE.Float32BufferAttribute(walls, 4));
  geometry.setAttribute('look', new THREE.Float32BufferAttribute(looks, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Pavement slabs: tops and kerb faces, without the unseen undersides. */
export function pavementGeometry(rects: { minX: number; maxX: number; minZ: number; maxZ: number }[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const quad = (corners: number[][], normal: number[]) => {
    const base = positions.length / 3;
    for (const c of corners) { positions.push(...c); normals.push(...normal); }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const h = KERB_HEIGHT;
  for (const { minX: a, maxX: b, minZ: c, maxZ: d } of rects) {
    quad([[a, h, d], [b, h, d], [b, h, c], [a, h, c]], [0, 1, 0]);
    quad([[a, 0, d], [b, 0, d], [b, h, d], [a, h, d]], [0, 0, 1]);
    quad([[b, 0, c], [a, 0, c], [a, h, c], [b, h, c]], [0, 0, -1]);
    quad([[b, 0, d], [b, 0, c], [b, h, c], [b, h, d]], [1, 0, 0]);
    quad([[a, 0, c], [a, 0, d], [a, h, d], [a, h, c]], [-1, 0, 0]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}
