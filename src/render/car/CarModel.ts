import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, color, float, max, mix, mx_noise_vec3, normalGeometry, normalWorld, positionLocal, positionWorld,
  smoothstep, step, transformNormalToView, uniform, uv, vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { VehicleSpec } from '../../data/vehicles.ts';
import type { VehicleState } from '../../sim/types.ts';
import { curve, skin, stationsBetween, type Section } from './shell.ts';

const PAINT = 0xd8720c;
const FRONT = -1.98;
const BACK = 1.98;
const ARCH = 0.385;

/** Material slots on the body shell. */
const Slot = { Paint: 0, Glass: 1, Trim: 2 } as const;

const box = (w: number, h: number, d: number, x: number, y: number, z: number, round = 0.015) =>
  new RoundedBoxGeometry(w, h, d, 2, Math.min(round, w / 2.1, h / 2.1, d / 2.1)).translate(x, y, z);
/** A cylinder whose flat faces point along z. */
const disc = (r: number, depth: number, x: number, y: number, z: number, sides = 24) =>
  new THREE.CylinderGeometry(r, r, depth, sides).rotateX(Math.PI / 2).translate(x, y, z);
const both = (make: (side: number) => THREE.BufferGeometry[]) => [...make(-1), ...make(1)];
const merge = (parts: THREE.BufferGeometry[]) => {
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!merged) throw new Error('Car parts could not be merged');
  return merged;
};

/**
 * The Yantra Chituwa: an original fastback coupe built from cross-sections.
 * Forward is -z and the origin is on the ground, matching the simulation.
 */
export class CarModel {
  readonly root = new THREE.Group();
  /** Everything held up by the springs. */
  private readonly wheels: THREE.Group[] = [];
  private readonly brakeGlow = uniform(0.35);
  private readonly reverseGlow = uniform(0);
  private readonly grounded = uniform(1);
  readonly headlights: THREE.SpotLight[] = [];
  private readonly tailLight = new THREE.PointLight(0xff1a10, 2, 7, 2);
  private readonly spec: VehicleSpec;

  constructor(spec: VehicleSpec) {
    this.spec = spec;
    this.addBody();
    this.addDetails();
    this.addWheels();
    this.addLights();
    this.addContactShadow();
    this.root.traverse((node) => {
      if (node instanceof THREE.Mesh && !node.userData.noShadow) node.castShadow = node.receiveShadow = true;
    });
  }

  update(state: VehicleState): void {
    state.wheels.forEach((wheel, i) => {
      const group = this.wheels[i]!;
      const { suspension, wheels } = this.spec;
      const sag = 9.81 / (2 * Math.PI * suspension.frequency) ** 2;
      const target = wheels.radius + suspension.travel - sag - wheel.drop;
      group.position.y += (target - group.position.y) * 0.6;
      group.rotation.y = -wheel.steerAngle;
      group.children[0]!.rotation.x = -wheel.rotation;
    });
    const touching = state.wheels.filter((w) => w.grounded).length / 4;
    this.grounded.value += (touching - this.grounded.value) * 0.35;
    const braking = state.braking || state.handbrake;
    this.brakeGlow.value = braking ? 6 : 1.3;
    this.tailLight.intensity = braking ? 9 : 1.4;
    this.reverseGlow.value = state.gear < 0 ? 2.5 : 0.02;
  }

  private addBody(): void {
    const { frontZ, rearZ, radius } = this.spec.wheels;
    const top = curve([[-1.98, 0.7], [-1.6, 0.775], [-0.8, 0.875], [0.2, 0.89], [1.3, 0.925], [1.98, 0.93]]);
    const width = curve([[-1.98, 0.735], [-1.3, 0.795], [0, 0.785], [1.25, 0.81], [1.98, 0.765]]);
    const under = curve([[-1.98, 0.27], [-1.7, 0.2], [0, 0.2], [1.7, 0.22], [1.98, 0.33]]);

    const lower = (z: number): Section => {
      // Round the plan shape and the edges toward both ends.
      const end = Math.max(Math.min(z - FRONT, BACK - z), 0);
      const inset = end < 0.16 ? 1 - Math.sqrt(1 - (1 - end / 0.16) ** 2) : 0;
      const w = width(z) - inset * 0.11;
      const t = top(z) - inset * 0.06;
      let bottom = under(z) + inset * 0.04;
      let flare = 0;
      for (const wheelZ of [frontZ, rearZ]) {
        const d = Math.abs(z - wheelZ);
        if (d < ARCH) bottom = Math.max(bottom, radius + Math.sqrt(ARCH * ARCH - d * d));
        flare = Math.max(flare, 1 - Math.max(d - ARCH * 0.75, 0) / 0.22);
      }
      const shoulder = t - 0.075;
      const points: Section = [];
      for (let i = 0; i <= 11; i++) {
        const y = bottom + ((shoulder - bottom) * i) / 11;
        const belly = Math.sin(Math.PI * Math.min(Math.max((y - 0.05) / 1.05, 0), 1)) * 0.045 - 0.045;
        const crease = 0.014 * Math.exp(-(((y - 0.69) / 0.03) ** 2));
        const lip = 0.028 * Math.max(flare, 0) * Math.max(1 - Math.abs(y - (bottom + 0.02)) / 0.2, 0);
        points.push([w + belly + crease + lip, y]);
      }
      const edge = points[points.length - 1]![0];
      for (let i = 1; i <= 5; i++) {
        const a = (i / 5) * (Math.PI / 2);
        points.push([edge - 0.075 * (1 - Math.cos(a)), shoulder + 0.07 * Math.sin(a)]);
      }
      const flat = points[points.length - 1]!;
      for (let i = 1; i <= 7; i++) {
        const k = i / 7;
        points.push([flat[0] * (1 - k), flat[1] + 0.028 * (1 - (1 - k) ** 2)]);
      }
      return points;
    };

    const archEdges = [frontZ, rearZ].flatMap((z) => [z - ARCH, z - ARCH * 0.97, z + ARCH * 0.97, z + ARCH]);
    const ends = [0.004, 0.015, 0.035, 0.065, 0.11].flatMap((d) => [FRONT + d, BACK - d]);
    const shell = skin(stationsBetween(FRONT, BACK, 0.045, [...archEdges, ...ends]), lower, () => Slot.Paint);

    const roof = curve([[-0.82, 0.87], [-0.62, 1.02], [-0.14, 1.285], [0.12, 1.32], [0.5, 1.305], [1.0, 1.16], [1.72, 0.93]]);
    const cabin = (z: number): Section => {
      const belt = top(z) - 0.02;
      const t = Math.max(roof(z), belt + 0.004);
      const rise = Math.max(t - belt, 0);
      const base = 0.715 - 0.07 * Math.max(z - 0.6, 0);
      const lean = (h: number) => base - 0.3 * h - 0.12 * h * h;
      const corner = Math.min(0.085, rise * 0.45);
      const points: Section = [[lean(0), belt]];
      for (const k of [0.1, 0.4, 0.7, 0.92]) points.push([lean((rise - corner) * k), belt + (rise - corner) * k]);
      const from = lean(rise - corner);
      points.push([from, belt + rise - corner]);
      for (let i = 1; i <= 4; i++) {
        const a = (i / 4) * (Math.PI / 2);
        points.push([from - corner * (1 - Math.cos(a)), belt + rise - corner * (1 - Math.sin(a))]);
      }
      const flat = points[points.length - 1]!;
      for (let i = 1; i <= 6; i++) points.push([flat[0] * (1 - i / 6), flat[1] + 0.02 * (1 - (1 - i / 6) ** 2)]);
      return points;
    };
    const pick = (row: number, z: number): number => {
      const side = row < 5;
      if (row === 0) return Slot.Trim;
      if (side) {
        if (z < -0.5 || z > 1.02) return Slot.Paint;
        if (z > 0.4 && z < 0.47) return Slot.Trim;
        return row === 4 ? Slot.Trim : Slot.Glass;
      }
      if (row < 10) return z < -0.7 || z > 1.6 ? Slot.Trim : Slot.Paint;
      if (z > -0.76 && z < -0.19) return Slot.Glass;
      if (z > 0.66 && z < 1.5) return Slot.Glass;
      return z < -0.7 || z > 1.55 ? Slot.Trim : Slot.Paint;
    };
    const greenhouse = skin(
      stationsBetween(-0.82, 1.72, 0.05, [-0.76, -0.5, -0.19, 0.4, 0.47, 0.66, 1.02, 1.5, 1.6]), cabin, pick, false,
    );

    const materials = [this.paint(), this.glass(), this.trim()];
    this.root.add(new THREE.Mesh(shell, materials), new THREE.Mesh(greenhouse, materials));
  }

  private paint(): THREE.Material {
    const material = new THREE.MeshPhysicalNodeMaterial({ clearcoat: 1, clearcoatRoughness: 0.04, metalness: 0.15 });
    const p = positionLocal;
    const side = step(0.7, abs(p.x));
    const line = (at: number, axis: ReturnType<typeof float>, half = 0.0035) =>
      smoothstep(half * 2, half * 0.8, abs(axis.sub(at)));
    const x = abs(p.x) as unknown as ReturnType<typeof float>;
    const y = p.y as unknown as ReturnType<typeof float>;
    const z = p.z as unknown as ReturnType<typeof float>;
    const above = smoothstep(0.79, 0.8, y);
    // Panel gaps are drawn, not modelled: doors, bonnet and boot lid.
    const doors = max(line(-0.66, z), line(0.5, z)).mul(side).mul(step(0.25, y)).mul(step(y, 0.9));
    const sill = line(0.27, y).mul(side).mul(step(-0.66, z)).mul(step(z, 0.5));
    const bonnet = max(line(0.64, x), float(0)).mul(step(z, -0.84)).mul(step(-1.86, z)).mul(smoothstep(0.7, 0.72, y));
    const boot = max(line(1.7, z), line(0.62, x).mul(step(1.7, z))).mul(above);
    const gaps = max(max(doors, sill), max(bonnet, boot));

    const charcoal = step(z, -0.84).mul(step(-1.86, z)).mul(step(x, 0.64)).mul(smoothstep(0.7, 0.72, y));
    const band = step(0.3, y).mul(step(y, 0.345)).mul(side);
    const base = mix(mix(color(PAINT), color(0x16181b), charcoal), color(0x16181b), band);
    material.colorNode = base.mul(gaps.oneMinus().mul(0.94).add(0.06));
    material.roughnessNode = mix(float(0.3), float(0.5), charcoal);
    // Beads of rain, faded with distance so they don't shimmer.
    const near = smoothstep(16, 3, positionWorld.distance(cameraPosition));
    const beads = mx_noise_vec3(p.mul(70)).mul(near).mul(0.09);
    material.clearcoatNormalNode = transformNormalToView(normalGeometry.add(beads)).normalize();
    return material;
  }

  private glass(): THREE.Material {
    const material = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.05, metalness: 0, ior: 1.5 });
    material.colorNode = color(0x07090c);
    // Darker straight on, brighter at a glance, with streaks of water running down.
    const streaks = mx_noise_vec3(positionLocal.mul(vec3(42, 9, 24))).mul(0.05);
    material.normalNode = transformNormalToView(normalGeometry.add(streaks)).normalize();
    return material;
  }

  private trim(): THREE.Material {
    return new THREE.MeshStandardNodeMaterial({ color: 0x0d0e10, roughness: 0.55 });
  }

  private addDetails(): void {
    const dark = this.trim();
    const chrome = new THREE.MeshStandardNodeMaterial({ color: 0xb9bec4, roughness: 0.18, metalness: 1 });
    const glow = (tint: number, strength: THREE.Node) => {
      const material = new THREE.MeshStandardNodeMaterial({ color: 0x120303, roughness: 0.2 });
      material.emissiveNode = color(tint).mul(strength as never);
      return material;
    };
    const add = (parts: THREE.BufferGeometry[], material: THREE.Material) =>
      this.root.add(new THREE.Mesh(merge(parts), material));

    add([
      box(1.12, 0.52, 3.5, 0, 0.46, 0), // floor and inner wings, seen through the arches
      box(1.34, 0.07, 1.62, 0, 0.22, 0),
      box(1.5, 0.13, 0.14, 0, 0.37, FRONT + 0.03, 0.05), box(1.54, 0.14, 0.14, 0, 0.42, BACK - 0.03, 0.05), // bumpers
      box(1.36, 0.03, 0.2, 0, 0.205, FRONT + 0.06), // front lip
      box(0.62, 0.15, 0.05, 0, 0.6, FRONT + 0.005), // grille
      ...[0.555, 0.6, 0.645].map((y) => box(0.6, 0.008, 0.03, 0, y, FRONT - 0.018, 0.003)),
      box(1.36, 0.17, 0.05, 0, 0.7, BACK - 0.006), // tail panel
      box(1.18, 0.02, 0.17, 0, 0.99, 1.83), ...both((s) => [box(0.03, 0.09, 0.1, s * 0.5, 0.95, 1.84)]), // spoiler
      ...both((s) => [
        disc(0.088, 0.06, s * 0.43, 0.6, FRONT + 0.01), disc(0.088, 0.06, s * 0.605, 0.605, FRONT + 0.025),
        box(0.05, 0.035, 0.06, s * 0.74, 0.92, -0.52), box(0.15, 0.1, 0.07, s * 0.83, 0.95, -0.5, 0.03), // mirrors
        box(0.012, 0.024, 0.13, s * 0.787, 0.77, 0.33), // handles
        box(0.012, 0.3, 0.2, s * 0.7, 0.25, 1.69), // mud flaps
        box(0.5, 0.01, 0.014, s * 0.3, 0.915, -0.77, 0.004).rotateY(0), // wipers
      ]),
      box(1.2, 0.2, 0.3, 0, 0.88, -0.48), // dashboard
      ...both((s) => [box(0.46, 0.58, 0.14, s * 0.33, 0.8, 0.34, 0.05), box(0.24, 0.16, 0.1, s * 0.33, 1.14, 0.38, 0.04)]),
      new THREE.CylinderGeometry(0.004, 0.003, 0.55, 5).rotateX(0.5).translate(-0.4, 1.5, 0.6),
    ], dark);

    // The driver: a simple seated figure behind the wheel (right-hand drive).
    const driver = new THREE.MeshStandardNodeMaterial({ color: 0x2b2622, roughness: 0.9 });
    add([
      box(0.4, 0.44, 0.22, 0.33, 0.86, 0.2, 0.09), new THREE.SphereGeometry(0.105, 14, 12).translate(0.33, 1.17, 0.17),
      box(0.09, 0.09, 0.44, 0.2, 0.92, -0.05, 0.04), box(0.09, 0.09, 0.44, 0.46, 0.92, -0.05, 0.04),
    ], driver);

    add(both((s) => [
      disc(0.072, 0.02, s * 0.43, 0.6, FRONT - 0.022), disc(0.072, 0.02, s * 0.605, 0.605, FRONT - 0.008),
    ]), glow(0xfff0d0, float(9)));
    add(both((s) => [disc(0.05, 0.03, s * 0.34, 0.4, FRONT - 0.05)]), glow(0xffb640, float(3.2))); // fog lamps
    add([
      box(1.26, 0.028, 0.02, 0, 0.745, BACK + 0.022, 0.006),
      ...both((s) => [box(0.27, 0.075, 0.02, s * 0.49, 0.685, BACK + 0.022, 0.01)]),
    ], glow(0xff1208, this.brakeGlow));
    add(both((s) => [box(0.09, 0.05, 0.02, s * 0.27, 0.685, BACK + 0.022, 0.008)]), glow(0xffffff, this.reverseGlow));
    add([
      ...both((s) => [disc(0.095, 0.02, s * 0.43, 0.6, FRONT + 0.012), disc(0.095, 0.02, s * 0.605, 0.605, FRONT + 0.026)]),
      ...[0.42, 0.54].map((x) => new THREE.CylinderGeometry(0.035, 0.035, 0.2, 14).rotateX(Math.PI / 2).translate(x, 0.27, 1.95)),
    ], chrome);
    this.addPlates();
  }

  /** Soft darkness under the car. Night lighting is too diffuse for shadow maps to ground it. */
  private addContactShadow(): void {
    const material = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    material.colorNode = color(0x000000);
    const edge = abs(uv().sub(0.5)).mul(2);
    material.opacityNode = smoothstep(1, 0.55, edge.x).mul(smoothstep(1, 0.78, edge.y)).mul(this.grounded).mul(0.82);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 4.7).rotateX(-Math.PI / 2), material);
    shadow.position.y = 0.025;
    shadow.userData.noShadow = true;
    this.root.add(shadow);
  }

  private addPlates(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#b3201c';
    c.fillRect(0, 0, 256, 64);
    c.strokeStyle = c.fillStyle = '#f4efe6';
    c.lineWidth = 4;
    c.strokeRect(4, 4, 248, 56);
    c.font = '700 40px "Roboto Condensed", "Arial Narrow", Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('KU 2 4771', 128, 34);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardNodeMaterial({ map, roughness: 0.4, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 });
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.11), material);
    rear.position.set(0, 0.565, BACK + 0.012);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.11), material);
    front.position.set(0, 0.37, FRONT - 0.045);
    front.rotation.y = Math.PI;
    this.root.add(rear, front);
  }

  private addWheels(): void {
    const { radius: r, width: w, halfTrack, frontZ, rearZ } = this.spec.wheels;
    const tyre = new THREE.LatheGeometry([
      [r * 0.66, -w * 0.42], [r * 0.8, -w * 0.52], [r * 0.95, -w * 0.48], [r, -w * 0.36], [r, w * 0.36],
      [r * 0.95, w * 0.48], [r * 0.8, w * 0.52], [r * 0.66, w * 0.42],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 36).rotateZ(-Math.PI / 2);
    const across = (radius: number, depth: number, x: number, sides = 28) =>
      new THREE.CylinderGeometry(radius, radius, depth, sides).rotateZ(Math.PI / 2).translate(x, 0, 0);
    const rubber = new THREE.MeshStandardNodeMaterial({ color: 0x0b0b0c, roughness: 0.75, side: THREE.DoubleSide });
    const rimMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xd9d4c8, roughness: 0.32, metalness: 0.35 });
    const dark = new THREE.MeshStandardNodeMaterial({ color: 0x17181a, roughness: 0.5, metalness: 0.6 });

    for (let i = 0; i < 4; i++) {
      const out = i % 2 === 0 ? -1 : 1;
      const face = out * w * 0.36;
      const rim: THREE.BufferGeometry[] = [
        new THREE.TorusGeometry(r * 0.655, 0.014, 8, 36).rotateY(Math.PI / 2).translate(out * w * 0.44, 0, 0),
        across(0.055, 0.05, face), across(0.03, 0.07, face, 12),
      ];
      for (let s = 0; s < 8; s++) {
        rim.push(new RoundedBoxGeometry(0.026, r * 0.6, 0.048, 2, 0.01).translate(face, r * 0.35, 0).rotateX((s / 8) * Math.PI * 2));
      }
      const spinning = new THREE.Group();
      const barrel = new THREE.CylinderGeometry(r * 0.66, r * 0.66, w * 0.86, 30, 1, true).rotateZ(Math.PI / 2);
      spinning.add(
        new THREE.Mesh(tyre, rubber), new THREE.Mesh(merge(rim), rimMaterial),
        new THREE.Mesh(merge([barrel, across(r * 0.5, 0.02, out * 0.01), across(r * 0.65, 0.01, -out * w * 0.3)]), dark),
      );
      (spinning.children[2] as THREE.Mesh).material = Object.assign(dark, { side: THREE.DoubleSide });
      const group = new THREE.Group();
      group.position.set((i % 2 === 0 ? -1 : 1) * halfTrack, r, i < 2 ? frontZ : rearZ);
      group.add(spinning);
      this.wheels.push(group);
      this.root.add(group);
    }
  }

  private addLights(): void {
    for (const side of [-1, 1]) {
      const light = new THREE.SpotLight(0xffecc8, 620, 70, 0.42, 0.75, 1.7);
      light.position.set(side * 0.52, 0.62, FRONT - 0.06);
      light.target.position.set(side * 1.1, -0.35, FRONT - 14);
      this.headlights.push(light);
      this.root.add(light, light.target);
    }
    this.tailLight.position.set(0, 0.5, BACK + 0.7);
    this.root.add(this.tailLight);

    // Light caught by the rain in front of the lamps.
    const beam = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    });
    beam.colorNode = color(0xffe9c4);
    const facing = abs(normalWorld.dot(positionWorld.sub(cameraPosition).normalize()));
    beam.opacityNode = facing.pow(1.6).mul(smoothstep(0, 0.95, uv().y).pow(3)).mul(0.04);
    for (const side of [-1, 1]) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(1.5, 8, 28, 1, true).translate(0, -4, 0).rotateX(Math.PI / 2 + 0.05).rotateY(-side * 0.03),
        beam,
      );
      cone.position.set(side * 0.52, 0.61, FRONT - 0.03);
      cone.userData.noShadow = true;
      this.root.add(cone);
    }
  }
}
