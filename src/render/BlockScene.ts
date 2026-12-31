import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, color, densityFogFactor, float, fog, mix, normalWorld, positionWorld, smoothstep, uv,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { QualityPreset } from '../data/quality.ts';
import { SIGNS } from '../data/signs.ts';
import { createRandom } from '../sim/random.ts';
import { TRANSFORM_STRIDE, type SimState } from '../sim/types.ts';
import {
  FLOOR_HEIGHT, KERB_HEIGHT, LAMP_HEIGHT, LOOSE_BODIES, WALL_HEIGHT, type BlockLayout, type Fixture, type LooseKind,
} from '../world/block.ts';
import type { Assets, Model } from './assets.ts';
import { LightPool, type Emitter } from './LightPool.ts';
import { createSignAtlas, signCell } from './signAtlas.ts';
import { facadeGeometry, facadeMaterial, pavementGeometry, pavingMaterial, roadMaterial, signMaterial } from './surfaces.ts';

const SODIUM = 0xff9a3c;
const FOG = 0x141a24;
const UP = new THREE.Vector3(0, 1, 0);

interface Part { matrix: THREE.Matrix4; tint: THREE.Color }

/** Draws the city block. Everything repeated is instanced, so the block costs a few dozen draw calls. */
export class BlockScene {
  readonly scene = new THREE.Scene();
  readonly lights: LightPool;
  private readonly moon = new THREE.DirectionalLight(0x93aede, 0.55);
  private readonly layout: BlockLayout;
  private readonly loose: { mesh: THREE.InstancedMesh; bodies: number[] }[] = [];

  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly fromRotation = new THREE.Quaternion();
  private readonly toRotation = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly matrix = new THREE.Matrix4();

  constructor(layout: BlockLayout, assets: Assets) {
    this.layout = layout;
    const emitters: Emitter[] = [];
    this.addSky(assets.sky);
    this.addGround(assets);
    this.addBuildings(assets);
    this.addSigns(emitters);
    this.addLamps(emitters);
    this.addCables();
    this.addProps(assets);
    this.addLoose();
    this.lights = new LightPool(emitters);
    this.scene.add(this.lights.group);
  }

  applyQuality(preset: QualityPreset): void {
    this.lights.resize(preset.lights);
    const shadow = this.moon.shadow;
    if (shadow.mapSize.x !== preset.shadowMapSize) {
      shadow.mapSize.setScalar(preset.shadowMapSize);
      shadow.map?.dispose();
      shadow.map = null;
    }
  }

  /** Bakes what the street looks like from the car, so wet and glossy surfaces reflect neon without screen-space rays. */
  bakeReflections(renderer: THREE.WebGPURenderer): void {
    const { spawn } = this.layout;
    this.lights.update(new THREE.Vector3(spawn.x, 2, 0));
    const generator = new THREE.PMREMGenerator(renderer);
    const probe = generator.fromScene(this.scene, 0, 0.3, 260, {
      size: 256, position: new THREE.Vector3(spawn.x + 3, 2.4, 6),
    });
    generator.dispose();
    this.scene.environment = probe.texture;
    this.scene.environmentIntensity = 0.75;
  }

  /** Moves loose props and the light pool. The car itself is handled by its own model. */
  sync(state: SimState, alpha: number, focus: THREE.Vector3): void {
    const first = state.vehicles.length;
    for (const { mesh, bodies } of this.loose) {
      bodies.forEach((body, i) => {
        const o = (first + body) * TRANSFORM_STRIDE;
        this.from.fromArray(state.previous, o).lerp(this.to.fromArray(state.current, o), alpha);
        this.fromRotation.fromArray(state.previous, o + 3).slerp(this.toRotation.fromArray(state.current, o + 3), alpha);
        mesh.setMatrixAt(i, this.matrix.compose(this.from, this.fromRotation, this.one));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.lights.update(focus);
    // Snap the moon's shadow to a grid so its edges don't crawl.
    const x = Math.round(focus.x / 2) * 2;
    const z = Math.round(focus.z / 2) * 2;
    this.moon.target.position.set(x, 0, z);
    this.moon.position.set(x - 22, 60, z + 16);
  }

  private addSky(sky: THREE.DataTexture): void {
    this.scene.background = sky;
    this.scene.environment = sky;
    this.scene.backgroundIntensity = 0.3;
    this.scene.environmentIntensity = 0.5;
    this.scene.fogNode = fog(color(FOG), densityFogFactor(float(0.011)));

    this.moon.castShadow = true;
    const camera = this.moon.shadow.camera;
    camera.left = camera.bottom = -28;
    camera.right = camera.top = 28;
    camera.near = 5;
    camera.far = 90;
    this.moon.shadow.normalBias = 0.04;
    this.scene.add(this.moon, this.moon.target);
  }

  private addGround(assets: Assets): void {
    const road = new THREE.Mesh(new THREE.PlaneGeometry(300, 260).rotateX(-Math.PI / 2), roadMaterial(assets));
    const paving = new THREE.Mesh(pavementGeometry(this.layout.pavements), pavingMaterial(assets));
    road.receiveShadow = paving.receiveShadow = true;
    this.scene.add(road, paving);
  }

  private addBuildings(assets: Assets): void {
    const { buildings } = this.layout;
    const facades = new THREE.Mesh(facadeGeometry(buildings), facadeMaterial(assets));
    facades.castShadow = facades.receiveShadow = true;
    this.scene.add(facades);

    // Ledges, awnings, balconies, air conditioners and tanks break up the flat walls.
    const random = createRandom(77);
    const boxes: Part[] = [];
    const tanks: Part[] = [];
    const awnings = [0x7a2020, 0x1f4a5c, 0x7a5a1c, 0x2e5234, 0x5a2c52];
    const concrete = 0x55524c;
    for (const b of buildings) {
      const turned = Math.abs(Math.sin(b.front)) > 0.5;
      const span = turned ? b.depth : b.width;
      const reach = (turned ? b.width : b.depth) / 2;
      /** Adds a box on the street face: `s` along the wall, `out` from it, `lean` tips it forward. */
      const add = (list: Part[], s: number, y: number, out: number, w: number, h: number, d: number, tint: number, lean = 0) => {
        const rotation = new THREE.Quaternion().setFromAxisAngle(UP, b.front);
        const position = new THREE.Vector3(s, 0, reach + out).applyQuaternion(rotation).add(new THREE.Vector3(b.x, y, b.z));
        rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), lean));
        list.push({ matrix: new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(w, h, d)), tint: new THREE.Color(tint) });
      };
      const columns = Math.max(Math.floor(span / 3.1 + 0.5), 1);
      const cell = span / columns;
      const floors = Math.round((b.height - 0.9) / FLOOR_HEIGHT);

      add(boxes, 0, FLOOR_HEIGHT - 0.12, 0.06, span, 0.22, 0.12, concrete);
      add(boxes, 0, b.height - 0.85, 0.09, span + 0.1, 0.16, 0.24, concrete);
      if (random() < 0.7) {
        const width = Math.min(cell * (1 + Math.floor(random() * columns)), span) - 0.3;
        const s = (random() - 0.5) * (span - width);
        add(boxes, s, 2.78, 0.62, width, 0.05, 1.3, awnings[Math.floor(random() * awnings.length)]!, 0.28);
      }
      for (let floor = 1; floor < floors; floor++) {
        const y = floor * FLOOR_HEIGHT;
        const hasBalconies = b.seed > 0.45 && floor > 1;
        for (let c = 0; c < columns; c++) {
          const s = (c + 0.5) * cell - span / 2;
          if (hasBalconies && (c + floor + Math.floor(b.seed * 10)) % 2 === 0) {
            const w = cell - 0.5;
            add(boxes, s, y + 0.06, 0.5, w, 0.12, 1, concrete);
            add(boxes, s, y + 1.02, 0.97, w, 0.05, 0.05, 0x1c1d20);
            add(boxes, s, y + 0.56, 0.97, w, 0.04, 0.03, 0x1c1d20);
            for (let p = 0; p <= 4; p++) add(boxes, s + (p / 4 - 0.5) * (w - 0.06), y + 0.56, 0.97, 0.035, 0.92, 0.035, 0x1c1d20);
          } else if (floor > 1 && random() < 0.26) {
            add(boxes, s + cell * 0.33, y + 0.62, 0.17, 0.72, 0.5, 0.32, 0x8c8f8e);
            add(boxes, s + cell * 0.33, y + 0.62, 0.335, 0.4, 0.4, 0.01, 0x17191b);
          }
        }
      }
      if (random() < 0.7) {
        const matrix = new THREE.Matrix4().makeTranslation(b.x + (random() - 0.5) * 4, b.height + 0.3, b.z + (random() - 0.5) * 4);
        tanks.push({ matrix, tint: new THREE.Color(random() < 0.6 ? 0x101113 : 0x34556b) });
      }
      // Drainpipe down one end.
      add(boxes, span / 2 - 0.25, b.height / 2 - 0.4, 0.07, 0.1, b.height - 0.9, 0.1, 0x3d3b38);
    }
    const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.5 });
    this.addInstances(new THREE.BoxGeometry(), solid, boxes, true);
    this.addInstances(new THREE.CylinderGeometry(0.7, 0.7, 1.8, 14), solid, tanks, false);
  }

  private addSigns(emitters: Emitter[]): void {
    const { signs } = this.layout;
    const box = new THREE.BoxGeometry();
    const cells = new Float32Array(signs.length * 4);
    const infos = new Float32Array(signs.length * 3);
    const mesh = new THREE.InstancedMesh(box, signMaterial(createSignAtlas(SIGNS)), signs.length);
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    signs.forEach((sign, i) => {
      const spec = SIGNS[sign.sign]!;
      const blade = sign.kind === 'blade';
      rotation.setFromAxisAngle(UP, sign.turn);
      position.set(sign.x, sign.y, sign.z);
      mesh.setMatrixAt(i, this.matrix.compose(position, rotation, new THREE.Vector3(sign.width, sign.height, 0.16)));
      cells.set(signCell(SIGNS, sign.sign, blade), i * 4);
      infos.set([spec.lit ? 1.5 : 3.6, blade ? 1 : 0, (i * 0.618) % 1], i * 3);
      // Boards light the pavement in front of them, blades the street around them.
      const out = blade ? sign.turn - Math.PI / 2 : sign.turn;
      emitters.push({
        position: new THREE.Vector3(sign.x + Math.sin(out) * 0.9, sign.y - 0.3, sign.z + Math.cos(out) * 0.9),
        color: new THREE.Color(spec.color), intensity: spec.lit ? 20 : 26, range: 15,
      });
    });
    box.setAttribute('cell', new THREE.InstancedBufferAttribute(cells, 4));
    box.setAttribute('info', new THREE.InstancedBufferAttribute(infos, 3));
    mesh.computeBoundingSphere();
    this.scene.add(mesh);
  }

  private addLamps(emitters: Emitter[]): void {
    const pole = mergeGeometries([
      new THREE.CylinderGeometry(0.055, 0.09, LAMP_HEIGHT, 10).translate(0, LAMP_HEIGHT / 2, 0),
      new THREE.CylinderGeometry(0.13, 0.15, 0.7, 10).translate(0, 0.35, 0),
      new THREE.CylinderGeometry(0.04, 0.045, 2, 8).rotateX(Math.PI / 2 - 0.12).translate(0, LAMP_HEIGHT + 0.08, 0.95),
      new THREE.BoxGeometry(0.26, 0.11, 0.62).translate(0, LAMP_HEIGHT + 0.17, 2.05),
    ])!;
    const lens = new THREE.BoxGeometry(0.2, 0.03, 0.5).translate(0, LAMP_HEIGHT + 0.1, 2.05);
    const cone = new THREE.ConeGeometry(3.2, LAMP_HEIGHT, 24, 1, true).translate(0, LAMP_HEIGHT / 2, 2.05);
    const parts = this.layout.lamps.map((lamp): Part => ({
      matrix: new THREE.Matrix4().makeRotationY(lamp.turn).setPosition(lamp.x, 0, lamp.z), tint: new THREE.Color(1, 1, 1),
    }));
    this.addInstances(pole, new THREE.MeshStandardNodeMaterial({ color: 0x2b2f33, roughness: 0.4, metalness: 0.6 }), parts, true);
    const glow = new THREE.MeshBasicNodeMaterial();
    glow.colorNode = color(SODIUM).mul(7);
    this.addInstances(lens, glow, parts, false);

    // Mist lit up under each lamp.
    const haze = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
    haze.colorNode = color(SODIUM);
    const facing = abs(normalWorld.dot(positionWorld.sub(cameraPosition).normalize()));
    const near = smoothstep(1.5, 9, positionWorld.distance(cameraPosition));
    haze.opacityNode = facing.pow(3).mul(uv().y.pow(5)).mul(near).mul(0.09);
    this.addInstances(cone, haze, parts, false).renderOrder = 2;

    for (const lamp of this.layout.lamps) {
      emitters.push({
        position: new THREE.Vector3(lamp.x + Math.sin(lamp.turn) * 2.05, LAMP_HEIGHT - 0.1, lamp.z + Math.cos(lamp.turn) * 2.05),
        color: new THREE.Color(SODIUM), intensity: 130, range: 27,
      });
    }
  }

  /** Sagging wires between lamp posts and across the street. */
  private addCables(): void {
    const random = createRandom(31);
    const { lamps } = this.layout;
    const tubes: THREE.BufferGeometry[] = [];
    const string = (a: THREE.Vector3, b: THREE.Vector3, sag: number) => {
      const middle = a.clone().lerp(b, 0.5);
      middle.y -= sag * 2;
      tubes.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, middle, b), 10, 0.014, 3));
    };
    for (const a of lamps) {
      for (const b of lamps) {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const distance = Math.hypot(dx, dz);
        const alongStreet = (dx > 0 && Math.abs(dz) < 0.1) || (dz > 0 && Math.abs(dx) < 0.1);
        if (!alongStreet || distance > 30) continue;
        for (let wire = 0; wire < 3; wire++) {
          const y = LAMP_HEIGHT - 0.25 - wire * 0.32;
          string(new THREE.Vector3(a.x, y, a.z), new THREE.Vector3(b.x, y + (random() - 0.5) * 0.2, b.z), 0.4 + random() * 0.9);
        }
      }
      // From the post up to a building behind it, and now and then across the road.
      const back = new THREE.Vector3(-Math.sin(a.turn), 0, -Math.cos(a.turn));
      const post = new THREE.Vector3(a.x, LAMP_HEIGHT - 0.3, a.z);
      string(post, post.clone().addScaledVector(back, 3.4).add(new THREE.Vector3((random() - 0.5) * 4, 1.2 + random() * 2, (random() - 0.5) * 4)), 0.3);
      if (random() < 0.5) string(post, post.clone().addScaledVector(back, -20).setY(LAMP_HEIGHT + 1.5 + random() * 2), 0.8);
    }
    this.scene.add(new THREE.Mesh(mergeGeometries(tubes)!, new THREE.MeshStandardNodeMaterial({ color: 0x050506, roughness: 0.6 })));
  }

  private addProps({ models }: Assets): void {
    const { layout } = this;
    const at = (fixtures: Fixture[], y = 0): Part[] => fixtures.map((f) => ({
      matrix: new THREE.Matrix4().makeRotationY(f.turn).setPosition(f.x, y, f.z), tint: new THREE.Color(1, 1, 1),
    }));
    this.addModel(models.covered_car, at(layout.parkedCars), [1.72, 1.36, 4.2]);
    this.addModel(models.concrete_road_barrier, at(layout.barriers), [1.6, 0.9, 0.6]);
    this.addModel(models.utility_box_01, at(layout.utilityBoxes, KERB_HEIGHT), [0.52, 1.12, 0.44]);

    const random = createRandom(12);
    const bags: Fixture[] = layout.utilityBoxes.flatMap((u) => Array.from({ length: 3 }, () => ({
      x: u.x + Math.cos(u.turn) * (0.6 + random() * 1.4) + (random() - 0.5) * 0.3,
      z: u.z - Math.sin(u.turn) * (0.6 + random() * 1.4) + (random() - 0.5) * 0.3, turn: random() * 6,
    })));
    this.addModel(models.trashbag, at(bags, KERB_HEIGHT), [0.6, 0.5, 0.6], false);

    const walls = layout.walls.map((w): Part => ({
      matrix: new THREE.Matrix4().compose(
        new THREE.Vector3((w.minX + w.maxX) / 2, WALL_HEIGHT / 2, (w.minZ + w.maxZ) / 2), new THREE.Quaternion(),
        new THREE.Vector3(w.maxX - w.minX, WALL_HEIGHT, w.maxZ - w.minZ),
      ),
      tint: new THREE.Color(0x5c5850),
    }));
    this.addInstances(new THREE.BoxGeometry(), new THREE.MeshStandardNodeMaterial({ roughness: 0.6 }), walls, true);
    this.addRamp();
  }

  private addRamp(): void {
    const { x, z, width, length, height } = this.layout.ramp;
    const w = width / 2;
    const l = length / 2;
    const side = new THREE.Shape([new THREE.Vector2(-l, 0), new THREE.Vector2(l, 0), new THREE.Vector2(-l, height)]);
    // The shape is drawn from the side, then turned so it is highest at -z.
    const geometry = new THREE.ExtrudeGeometry(side, { depth: width, bevelEnabled: false }).translate(0, 0, -w).rotateY(-Math.PI / 2);
    const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.38, metalness: 0.35 });
    const down = positionWorld.z.sub(z);
    const across = abs(positionWorld.x.sub(x));
    const chevron = smoothstep(0.48, 0.52, down.add(across).div(1.4).fract());
    material.colorNode = mix(color(0x2c2e31), color(0xb5760f), chevron.mul(smoothstep(0.35, 0.36, across.div(width))));
    const ramp = new THREE.Mesh(geometry, material);
    ramp.position.set(x, 0, z);
    ramp.castShadow = ramp.receiveShadow = true;
    this.scene.add(ramp);
  }

  private addLoose(): void {
    const paint = (geometry: THREE.BufferGeometry, tint: number) => {
      const c = new THREE.Color(tint);
      const count = geometry.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) c.toArray(colors, i * 3);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return geometry.index ? geometry.toNonIndexed() : geometry;
    };
    const ring = (top: number, bottom: number, h: number, y: number, tint: number, sides = 16) =>
      paint(new THREE.CylinderGeometry(top, bottom, h, sides).translate(0, y, 0), tint);
    const slats = (y: number) => [-1, 1].flatMap((s) => [
      paint(new THREE.BoxGeometry(0.8, 0.12, 0.03).translate(0, y, s * 0.385), 0x8a5e34),
      paint(new THREE.BoxGeometry(0.03, 0.12, 0.74).translate(s * 0.385, y, 0), 0x7c532d),
    ]);
    const { cone, crate, bin } = LOOSE_BODIES;
    const shapes: Record<LooseKind, THREE.BufferGeometry[]> = {
      cone: [
        paint(new THREE.BoxGeometry(0.4, 0.04, 0.4).translate(0, 0.02 - cone.half[1], 0), 0x17181a),
        ring(0.105, 0.15, 0.2, 0.14 - cone.half[1], 0xe8480c), ring(0.075, 0.105, 0.14, 0.31 - cone.half[1], 0xe6e2d8),
        ring(0.05, 0.075, 0.12, 0.44 - cone.half[1], 0xe8480c), ring(0.028, 0.05, 0.18, 0.59 - cone.half[1], 0xe8480c),
      ],
      crate: [-0.25, -0.08, 0.09, 0.25].flatMap(slats).concat(
        paint(new THREE.BoxGeometry(0.74, 0.03, 0.74).translate(0, 0.02 - crate.half[1], 0), 0x6d4826),
        [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => paint(new THREE.BoxGeometry(0.06, 0.62, 0.06).translate(a! * 0.35, 0, b! * 0.35), 0x5f3f20)),
      ),
      bin: [
        ring(0.28, 0.24, 0.8, 0.4 - bin.half[1], 0x2c5a3c), ring(0.3, 0.3, 0.06, 0.82 - bin.half[1], 0x1f4029),
        ring(0.12, 0.28, 0.08, 0.86 - bin.half[1], 0x1f4029),
      ],
    };
    const material = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.45 });
    for (const kind of Object.keys(shapes) as LooseKind[]) {
      const bodies = this.layout.loose.flatMap((item, i) => (item.kind === kind ? [i] : []));
      if (bodies.length === 0) continue;
      const mesh = new THREE.InstancedMesh(mergeGeometries(shapes[kind])!, material, bodies.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false; // props move, and there are few of them
      this.loose.push({ mesh, bodies });
      this.scene.add(mesh);
    }
  }

  /** Places a scanned model, scaled to the size its physics box has. The longest side runs along z or x to match. */
  private addModel({ geometry, material }: Model, parts: Part[], size: [number, number, number], shadows = true): void {
    const fitted = geometry.clone();
    fitted.computeBoundingBox();
    const box = fitted.boundingBox!;
    const extent = box.getSize(new THREE.Vector3());
    if (extent.x > extent.z !== size[0] > size[2]) {
      fitted.rotateY(Math.PI / 2);
      fitted.computeBoundingBox();
      fitted.boundingBox!.getSize(extent);
    }
    const b = fitted.boundingBox!;
    fitted.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    fitted.scale(size[0] / extent.x, size[1] / extent.y, size[2] / extent.z);
    material.roughness *= 0.7; // it's raining
    this.addInstances(fitted, material, parts, shadows);
  }

  private addInstances(geometry: THREE.BufferGeometry, material: THREE.Material, parts: Part[], shadows: boolean): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
    parts.forEach((part, i) => {
      mesh.setMatrixAt(i, part.matrix);
      mesh.setColorAt(i, part.tint);
    });
    mesh.castShadow = mesh.receiveShadow = shadows;
    mesh.computeBoundingSphere();
    this.scene.add(mesh);
    return mesh;
  }
}
