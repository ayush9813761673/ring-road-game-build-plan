import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, color, densityFogFactor, float, fog, hash, instanceIndex, mix, mx_noise_float,
  normalMap, positionGeometry, positionLocal, positionWorld, smoothstep, step, texture, time, uv, vec2, vec3,
} from 'three/tsl';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { QualityPreset } from '../data/quality.ts';
import { CRATE_HALF_SIZE } from '../sim/Simulation.ts';
import { createRandom } from '../sim/random.ts';
import { TRANSFORM_STRIDE, type SimState } from '../sim/types.ts';

const STREET_LENGTH = 420;
const ROAD_HALF_WIDTH = 8;
const NEON = [0xff2d6f, 0x19d3ff, 0xffa630, 0x8f5bff, 0x35ffb0, 0xff5a36];
const MAX_LIGHTS = 320;
const MAX_RAIN = 14000;
const MAX_SEPARATE_MESHES = 3000;
const FOG_COLOR = 0x10161f;

/** A throwaway night street for measuring frame cost. Milestone 1 replaces it with a real block. */
export class StressScene {
  readonly scene = new THREE.Scene();
  private readonly lights: THREE.PointLight[] = [];
  private readonly moon = new THREE.DirectionalLight(0x9db8e8, 0.5);
  private readonly separate = new THREE.Group();
  private crates!: THREE.InstancedMesh;
  private rain!: THREE.InstancedMesh;

  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly fromRotation = new THREE.Quaternion();
  private readonly toRotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly matrix = new THREE.Matrix4();

  static async load(crateCount: number): Promise<StressScene> {
    const stress = new StressScene();
    const textures = new THREE.TextureLoader();
    const [sky, diffuse, normal, rough] = await Promise.all([
      new HDRLoader().loadAsync('/assets/night_overcast_1k.hdr'),
      textures.loadAsync('/assets/asphalt_diff.webp'),
      textures.loadAsync('/assets/asphalt_nor.webp'),
      textures.loadAsync('/assets/asphalt_rough.webp'),
    ]);
    stress.addSky(sky);
    stress.addGround(diffuse, normal, rough);
    stress.addStreet();
    stress.addCrates(crateCount);
    stress.addRain();
    return stress;
  }

  applyQuality(preset: QualityPreset): void {
    // Hidden lights are skipped entirely. Spread them so every preset lights the whole street.
    const stride = MAX_LIGHTS / preset.lights;
    // They alternate between the two sides, so step in pairs to light both.
    this.lights.forEach((light, i) => {
      light.visible = Math.floor(i / 2) % stride < 1;
    });
    this.rain.count = preset.rainDrops;
    const shadow = this.moon.shadow;
    if (shadow.mapSize.x !== preset.shadowMapSize) {
      shadow.mapSize.setScalar(preset.shadowMapSize);
      shadow.map?.dispose();
      shadow.map = null;
    }
  }

  /** Shows this many meshes that each cost their own draw call. */
  setSeparateMeshes(count: number): void {
    this.separate.children.forEach((mesh, i) => {
      mesh.visible = i < count;
    });
  }

  /** Copies simulation transforms to the screen, blended between the last two ticks. */
  sync(state: SimState, alpha: number): void {
    const { previous: a, current: b } = state;
    for (let i = 0, o = 0; i < this.crates.count; i++, o += TRANSFORM_STRIDE) {
      this.from.fromArray(a, o).lerp(this.to.fromArray(b, o), alpha);
      this.fromRotation.fromArray(a, o + 3).slerp(this.toRotation.fromArray(b, o + 3), alpha);
      this.crates.setMatrixAt(i, this.matrix.compose(this.from, this.fromRotation, this.scale));
    }
    this.crates.instanceMatrix.needsUpdate = true;
  }

  private addSky(sky: THREE.DataTexture): void {
    sky.mapping = THREE.EquirectangularReflectionMapping;
    this.scene.background = sky;
    this.scene.environment = sky;
    this.scene.backgroundIntensity = 0.35;
    this.scene.environmentIntensity = 0.45;
    this.scene.fogNode = fog(color(FOG_COLOR), densityFogFactor(float(0.009)));

    this.moon.position.set(-40, 70, 30);
    this.moon.castShadow = true;
    const camera = this.moon.shadow.camera;
    camera.left = camera.bottom = -45;
    camera.right = camera.top = 45;
    camera.near = 10;
    camera.far = 180;
    this.moon.shadow.normalBias = 0.05;
    this.scene.add(this.moon, this.moon.target);
  }

  private addGround(diffuse: THREE.Texture, normal: THREE.Texture, rough: THREE.Texture): void {
    for (const map of [diffuse, normal, rough]) {
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.anisotropy = 8;
    }
    diffuse.colorSpace = THREE.SRGBColorSpace;

    const p = positionWorld.xz;
    const tiled = p.mul(1 / 3); // the scan covers 3 m x 3 m
    const puddle = smoothstep(0.0, 0.32, mx_noise_float(p.mul(0.16)).add(mx_noise_float(p.mul(0.7)).mul(0.25)));

    const material = new THREE.MeshStandardNodeMaterial();
    material.colorNode = texture(diffuse, tiled).rgb.mul(mix(float(0.5), float(0.22), puddle));
    material.roughnessNode = mix(texture(rough, tiled).g.mul(0.5), float(0.04), puddle);
    material.metalnessNode = float(0);
    material.normalNode = normalMap(texture(normal, tiled), vec2(mix(float(0.7), float(0.05), puddle)));

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2), material);
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  private addStreet(): void {
    const random = createRandom(2024);
    const box = new THREE.BoxGeometry().translate(0, 0.5, 0);
    const buildings: THREE.Matrix4[] = [];
    const signs: THREE.Matrix4[] = [];
    const signColors: THREE.Color[] = [];
    const place = (x: number, y: number, z: number, sx: number, sy: number, sz: number) =>
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz),
      );

    const addSign = (x: number, y: number, z: number, height: number, tint: number, side: number) => {
      signs.push(place(x, y, z, 0.18, height, 1.1));
      signColors.push(new THREE.Color(tint).multiplyScalar(3.2));
      const light = new THREE.PointLight(tint, 28, 16, 2);
      light.position.set(x - side * 0.8, y + height / 2, z);
      this.lights.push(light);
    };

    for (const side of [-1, 1]) {
      for (let row = 0; row < 3; row++) {
        for (let z = -STREET_LENGTH / 2; z < STREET_LENGTH / 2; z += 10) {
          const height = 9 + random() * 20 + row * 9;
          const depth = 10 + random() * 3;
          const x = side * (ROAD_HALF_WIDTH + 4 + row * 17 + depth / 2);
          buildings.push(place(x, 0, z + 5, depth, height, 9 + random() * 0.9));
        }
      }
    }

    // Lights are created in an order that alternates sides and works along the street.
    const perSide = MAX_LIGHTS / 2;
    for (let i = 0; i < perSide; i++) {
      for (const side of [-1, 1]) {
        const z = -STREET_LENGTH / 2 + ((i + random() * 0.6) / perSide) * STREET_LENGTH;
        const tint = NEON[Math.floor(random() * NEON.length)]!;
        addSign(side * (ROAD_HALF_WIDTH + 3.4), 2.8 + random() * 4, z, 0.7 + random() * 2.4, tint, side);
      }
    }
    this.scene.add(...this.lights);

    // Windows are drawn by the shader, so a tower costs 12 triangles.
    const facade = new THREE.MeshStandardNodeMaterial();
    const along = positionWorld.x.add(positionWorld.z);
    const cell = vec2(along.div(1.7), positionWorld.y.div(3.1));
    const inCell = cell.fract();
    const pane = step(0.22, inCell.x).mul(step(inCell.x, 0.78)).mul(step(0.28, inCell.y)).mul(step(inCell.y, 0.8));
    const id = cell.floor();
    const chance = hash(id.x.mul(57).add(id.y.mul(131)).add(instanceIndex.toFloat().mul(977)));
    const lit = step(0.72, chance).mul(pane).mul(step(3.1, positionWorld.y));
    facade.colorNode = mix(vec3(0.16, 0.15, 0.15), vec3(0.03, 0.04, 0.05), pane);
    facade.roughnessNode = mix(float(0.85), float(0.12), pane);
    facade.emissiveNode = mix(color(0xffb066), color(0x9fc8ff), step(0.93, chance)).mul(lit).mul(0.9);
    this.addInstances(box, facade, buildings, true);

    const neon = new THREE.MeshBasicNodeMaterial();
    const signMesh = this.addInstances(box, neon, signs, false);
    signColors.forEach((tint, i) => signMesh.setColorAt(i, tint));

    // One geometry and one material on purpose: this isolates the cost of separate draws.
    const prop = new THREE.MeshStandardNodeMaterial({ color: 0x4a4f57, roughness: 0.5, metalness: 0.4 });
    for (let i = 0; i < MAX_SEPARATE_MESHES; i++) {
      const mesh = new THREE.Mesh(box, prop);
      const side = i % 2 ? 1 : -1;
      mesh.position.set(side * (ROAD_HALF_WIDTH + random() * 3), 0, (random() - 0.5) * STREET_LENGTH);
      mesh.scale.setScalar(0.25 + random() * 0.4);
      mesh.visible = false;
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      this.separate.add(mesh);
    }
    this.scene.add(this.separate);
  }

  private addInstances(
    geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[], shadows: boolean,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.castShadow = mesh.receiveShadow = shadows;
    this.scene.add(mesh);
    return mesh;
  }

  private addCrates(count: number): void {
    const size = CRATE_HALF_SIZE * 2;
    const material = new THREE.MeshStandardNodeMaterial({ color: 0x8a5a34, roughness: 0.55 });
    this.crates = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), material, count);
    this.crates.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.crates.castShadow = this.crates.receiveShadow = true;
    this.crates.frustumCulled = false;
    this.scene.add(this.crates);
  }

  private addRain(): void {
    const offsets = new Float32Array(MAX_RAIN * 4);
    const random = createRandom(99);
    for (let i = 0; i < offsets.length; i++) offsets[i] = random();
    const geometry = new THREE.PlaneGeometry(0.012, 0.75);
    geometry.setAttribute('drop', new THREE.InstancedBufferAttribute(offsets, 4));

    // Drops live in a box that wraps around the camera, moved entirely on the GPU.
    const area = 44;
    const height = 20;
    const drop = attribute<'vec4'>('drop', 'vec4');
    const wrap = (start: ReturnType<typeof float>, centre: ReturnType<typeof float>, span: number) =>
      start.mul(span).sub(centre).mod(span).sub(span / 2).add(centre);
    const fall = drop.y.mul(height).sub(time.mul(drop.w.mul(5).add(17))).mod(height);
    const base = vec3(
      wrap(drop.x as never, cameraPosition.x as never, area),
      fall.add(cameraPosition.y.sub(height / 2)),
      wrap(drop.z as never, cameraPosition.z as never, area),
    );
    const material = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    // Turn each streak around the vertical axis so it faces the camera.
    const toCamera = cameraPosition.xz.sub(base.xz).normalize();
    material.positionNode = base.add(
      vec3(toCamera.y.mul(positionGeometry.x), positionGeometry.y, toCamera.x.negate().mul(positionGeometry.x)),
    );
    material.colorNode = color(0x9fb6cc);
    material.opacityNode = smoothstep(0, 0.5, uv().y).mul(smoothstep(1, 0.5, uv().y)).mul(0.22)
      .mul(step(0.02, positionLocal.y));

    this.rain = new THREE.InstancedMesh(geometry, material, MAX_RAIN);
    const identity = new THREE.Matrix4();
    for (let i = 0; i < MAX_RAIN; i++) this.rain.setMatrixAt(i, identity);
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }
}
