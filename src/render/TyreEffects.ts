import * as THREE from 'three/webgpu';
import { attribute, color, float, positionLocal, smoothstep, uv, vec3 } from 'three/tsl';
import type { VehicleState } from '../sim/types.ts';

const SEGMENTS = 1200;
const PUFFS = 220;
/** Sliding speed, in m/s, where a tyre starts to leave a mark. */
const MARK_FROM = 1.6;

interface Puff { life: number; span: number; size: number; position: THREE.Vector3; velocity: THREE.Vector3; strength: number }

/** Skid marks on the road, and the water and smoke thrown up by the tyres. */
export class TyreEffects {
  readonly group = new THREE.Group();
  private readonly marks: THREE.BufferGeometry;
  private readonly markPositions: THREE.BufferAttribute;
  private readonly markStrength: THREE.BufferAttribute;
  private nextMark = 0;
  /** Left and right edge of the last mark under each wheel. */
  private readonly trail: ({ left: THREE.Vector3; right: THREE.Vector3; centre: THREE.Vector3; strength: number } | null)[] = [];
  private readonly puffs: Puff[] = [];
  private nextPuff = 0;
  private readonly puffMesh: THREE.InstancedMesh;
  private readonly puffStrength: THREE.InstancedBufferAttribute;
  private readonly owed: number[] = [];

  private readonly matrix = new THREE.Matrix4();
  private readonly scale = new THREE.Vector3();

  constructor() {
    this.marks = new THREE.BufferGeometry();
    this.markPositions = new THREE.BufferAttribute(new Float32Array(SEGMENTS * 12), 3);
    this.markStrength = new THREE.BufferAttribute(new Float32Array(SEGMENTS * 4), 1);
    this.markPositions.setUsage(THREE.DynamicDrawUsage);
    this.markStrength.setUsage(THREE.DynamicDrawUsage);
    this.marks.setAttribute('position', this.markPositions);
    this.marks.setAttribute('strength', this.markStrength);
    const index: number[] = [];
    for (let i = 0; i < SEGMENTS; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
    this.marks.setIndex(index);
    const rubber = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    rubber.colorNode = color(0x020203);
    rubber.opacityNode = attribute<'float'>('strength', 'float');
    const marks = new THREE.Mesh(this.marks, rubber);
    marks.frustumCulled = false;
    marks.renderOrder = 1;

    const plane = new THREE.PlaneGeometry(1, 1);
    this.puffStrength = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS), 1);
    this.puffStrength.setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute('strength', this.puffStrength);
    const mist = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    mist.colorNode = vec3(0.13, 0.13, 0.14);
    const distance = uv().sub(0.5).length().mul(2);
    // Fade where the puff meets the road, so there is no hard line.
    mist.opacityNode = smoothstep(1, 0.1, distance).mul(attribute<'float'>('strength', 'float')).mul(smoothstep(float(-0.02), float(0.25), positionLocal.y));
    this.puffMesh = new THREE.InstancedMesh(plane, mist, PUFFS);
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.renderOrder = 2;
    for (let i = 0; i < PUFFS; i++) {
      this.puffs.push({ life: 1, span: 1, size: 0, position: new THREE.Vector3(), velocity: new THREE.Vector3(), strength: 0 });
      this.puffMesh.setMatrixAt(i, this.matrix.makeScale(0, 0, 0));
    }
    this.group.add(marks, this.puffMesh);
  }

  update(state: VehicleState, seconds: number, camera: THREE.Camera, tyreWidth: number): void {
    state.wheels.forEach((wheel, i) => {
      this.leaveMark(i, wheel.grounded && wheel.slide > MARK_FROM, wheel, state, tyreWidth);
      if (!wheel.grounded || seconds === 0) return;
      const slide = Math.max(wheel.slide - 2, 0);
      const rate = Math.min(slide * 5, 45) + Math.max(state.speed - 9, 0) * (i > 1 ? 1.1 : 0.4);
      this.owed[i] = (this.owed[i] ?? 0) + rate * seconds;
      while (this.owed[i]! >= 1) {
        this.owed[i]!--;
        this.spray(wheel, state, slide);
      }
    });
    this.movePuffs(seconds, camera);
  }

  private leaveMark(i: number, marking: boolean, wheel: VehicleState['wheels'][number], state: VehicleState, width: number): void {
    if (!marking) { this.trail[i] = null; return; }
    const centre = new THREE.Vector3(wheel.contactX, wheel.contactY + 0.012, wheel.contactZ);
    const last = this.trail[i];
    const direction = last ? centre.clone().sub(last.centre) : new THREE.Vector3(state.velocityX, 0, state.velocityZ);
    if (last && direction.lengthSq() < 0.14 * 0.14) return;
    if (direction.lengthSq() < 1e-4) return;
    const side = new THREE.Vector3(-direction.z, 0, direction.x).normalize().multiplyScalar(width / 2);
    const strength = Math.min((wheel.slide - MARK_FROM) / 9, 1) * 0.5;
    const next = { left: centre.clone().sub(side), right: centre.clone().add(side), centre, strength };
    if (last && direction.length() < 3) {
      const v = this.nextMark * 4;
      [last.left, last.right, next.left, next.right].forEach((p, c) => {
        this.markPositions.setXYZ(v + c, p.x, p.y, p.z);
        this.markStrength.setX(v + c, c < 2 ? last.strength : strength);
      });
      this.nextMark = (this.nextMark + 1) % SEGMENTS;
      this.markPositions.needsUpdate = this.markStrength.needsUpdate = true;
    }
    this.trail[i] = next;
  }

  private spray(wheel: VehicleState['wheels'][number], state: VehicleState, slide: number): void {
    const puff = this.puffs[this.nextPuff]!;
    this.nextPuff = (this.nextPuff + 1) % PUFFS;
    const loose = () => Math.random() - 0.5; // cosmetic only
    puff.life = 0;
    puff.span = 0.45 + Math.random() * 0.5 + slide * 0.02;
    puff.size = 0.3 + Math.random() * 0.25;
    puff.strength = Math.min(0.07 + slide * 0.022 + state.speed * 0.004, 0.24);
    puff.position.set(wheel.contactX + loose() * 0.2, wheel.contactY + 0.1, wheel.contactZ + loose() * 0.2);
    puff.velocity.set(
      state.velocityX * 0.35 + loose() * 1.6, 0.7 + Math.random() * 1.1 + slide * 0.06, state.velocityZ * 0.35 + loose() * 1.6,
    );
  }

  private movePuffs(seconds: number, camera: THREE.Camera): void {
    this.puffs.forEach((puff, i) => {
      if (puff.life >= 1) {
        if (puff.strength > 0) {
          puff.strength = 0;
          this.puffMesh.setMatrixAt(i, this.matrix.makeScale(0, 0, 0));
        }
        return;
      }
      puff.life += seconds / puff.span;
      puff.velocity.multiplyScalar(1 - Math.min(2.2 * seconds, 0.9));
      puff.velocity.y -= 0.9 * seconds;
      puff.position.addScaledVector(puff.velocity, seconds);
      puff.position.y = Math.max(puff.position.y, 0.08);
      const size = puff.size + puff.life * 1.5;
      this.puffMesh.setMatrixAt(i, this.matrix.compose(puff.position, camera.quaternion, this.scale.setScalar(size)));
      this.puffStrength.setX(i, puff.strength * Math.max(1 - puff.life, 0) ** 1.5);
    });
    this.puffMesh.instanceMatrix.needsUpdate = true;
    this.puffStrength.needsUpdate = true;
  }
}
