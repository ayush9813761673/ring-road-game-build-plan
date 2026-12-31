import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, color, cross, float, floor, fract, hash, positionGeometry, smoothstep, time, uniform, uv, vec3,
} from 'three/tsl';
import { createRandom } from '../sim/random.ts';

const MAX_DROPS = 14000;
const MAX_SPLASHES = 1600;
type Float = THREE.Node<'float'>;

/** Rain streaks and splashes in a box that wraps around the camera, moved entirely on the GPU. */
export class Weather {
  readonly group = new THREE.Group();
  private readonly drops: THREE.InstancedMesh;
  private readonly splashes: THREE.InstancedMesh;
  /** Rain as the camera sees it: falling, plus rushing toward a moving car. */
  private readonly streak = uniform(new THREE.Vector3(0, -1, 0));

  constructor() {
    this.drops = this.addDrops();
    this.splashes = this.addSplashes();
  }

  setCount(drops: number): void {
    this.drops.count = drops;
    this.splashes.count = Math.min(Math.round(drops / 8), MAX_SPLASHES);
  }

  update(cameraVelocity: THREE.Vector3): void {
    this.streak.value.set(1.2, -20, 0.6).addScaledVector(cameraVelocity, -0.55).normalize();
  }

  private addDrops(): THREE.InstancedMesh {
    const area = 40;
    const height = 18;
    const random = createRandom(99);
    const drop = attribute<'vec4'>('drop', 'vec4');
    const wrap = (start: Float, centre: Float, span: number) =>
      start.mul(span).sub(centre).mod(span).sub(span / 2).add(centre);
    const fall = drop.y.mul(height).sub(time.mul(drop.w.mul(5).add(17))).mod(height);
    const base = vec3(
      wrap(drop.x as Float, cameraPosition.x as Float, area),
      fall.add(cameraPosition.y.sub(height * 0.4)),
      wrap(drop.z as Float, cameraPosition.z as Float, area),
    );
    const material = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    });
    const across = cross(this.streak, cameraPosition.sub(base)).normalize();
    material.positionNode = base.add(across.mul(positionGeometry.x)).add(this.streak.mul(positionGeometry.y.negate()));
    material.colorNode = color(0xa9bdd2);
    const near = smoothstep(0.6, 3, base.distance(cameraPosition));
    material.opacityNode = smoothstep(0, 0.5, uv().y).mul(smoothstep(1, 0.5, uv().y)).mul(0.2).mul(near);
    return this.instance(new THREE.PlaneGeometry(0.009, 1.1), material, MAX_DROPS, () => random());
  }

  private addSplashes(): THREE.InstancedMesh {
    const area = 22;
    const random = createRandom(5);
    const drop = attribute<'vec4'>('drop', 'vec4');
    const life = time.mul(2.6).add(drop.w.mul(11));
    const cycle = floor(life);
    const age = fract(life);
    // Each splash lands somewhere new every time it restarts.
    const place = (salt: number, centre: Float) => {
      const start = hash(drop.x.mul(7919).add(cycle.mul(salt)));
      return start.mul(area).sub(centre).mod(area).sub(area / 2).add(centre);
    };
    const x = place(3.1, cameraPosition.x as Float);
    const z = place(5.7, cameraPosition.z as Float);
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const base = vec3(x, 0.02, z);
    const across = cross(vec3(0, 1, 0), cameraPosition.sub(base)).normalize();
    const size = age.mul(0.06).add(0.02);
    material.positionNode = base.add(across.mul(positionGeometry.x.mul(size)))
      .add(vec3(0, positionGeometry.y.add(0.5).mul(size).mul(age.oneMinus().add(0.3)), 0));
    material.colorNode = color(0xb4c4d6);
    // A little crown: bright at the rim, empty in the middle.
    const side = abs(uv().x.sub(0.5)).mul(2);
    const crown = smoothstep(0.25, 0.8, side).mul(smoothstep(1, 0.85, side)).add(float(0.25).mul(smoothstep(0.5, 0, side)));
    material.opacityNode = crown.mul(smoothstep(0, 0.2, uv().y)).mul(smoothstep(1, 0.6, uv().y)).mul(age.oneMinus()).mul(0.13);
    return this.instance(new THREE.PlaneGeometry(1, 1), material, MAX_SPLASHES, () => random());
  }

  private instance(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, random: () => number): THREE.InstancedMesh {
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = random();
    geometry.setAttribute('drop', new THREE.InstancedBufferAttribute(seeds, 4));
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    const identity = new THREE.Matrix4();
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    this.group.add(mesh);
    return mesh;
  }
}
