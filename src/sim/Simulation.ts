import RAPIER from '@dimforge/rapier3d-compat';
import type { VehicleSpec } from '../data/vehicles.ts';
import {
  END_X, END_Z, KERB_HEIGHT, LAMP_HEIGHT, LOOSE_BODIES, ROAD_X, ROAD_Z, WALL_HEIGHT, type BlockLayout,
} from '../world/block.ts';
import { clamp, dot, rotate, yawQuat } from './math.ts';
import { TRANSFORM_STRIDE, type Command, type SimState } from './types.ts';
import { Vehicle } from './Vehicle.ts';

export const TICK_RATE = 60;
export const TICK_SECONDS = 1 / TICK_RATE;
/** Springs and tyres are stiff, so each tick runs the physics in smaller steps. */
const SUBSTEPS = 2;
/** Speed change from a collision, in m/s, that counts as an impact. */
const MIN_IMPACT = 0.7;

export interface SimConfig {
  layout: BlockLayout;
  /** One vehicle per player. */
  vehicles: VehicleSpec[];
}

/**
 * The game world with no rendering, DOM or clock. The same class runs in the
 * browser and in Node: commands go in, one fixed tick runs, state comes out.
 */
export class Simulation {
  readonly state: SimState;
  readonly vehicles: Vehicle[];
  private readonly layout: BlockLayout;
  private readonly world: RAPIER.World;
  private readonly bodies: RAPIER.RigidBody[];

  static async create(config: SimConfig): Promise<Simulation> {
    await RAPIER.init();
    return new Simulation(config);
  }

  private constructor({ layout, vehicles }: SimConfig) {
    this.layout = layout;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = TICK_SECONDS / SUBSTEPS;
    this.addStatics();

    const { spawn } = layout;
    this.vehicles = vehicles.map((spec, i) =>
      new Vehicle(this.world, spec, { x: spawn.x, y: 0.05, z: spawn.z + i * 7 }, spawn.turn));
    this.bodies = [...this.vehicles.map((v) => v.body), ...this.addLooseProps()];

    this.world.step(); // builds the query structures the first suspension rays need
    const size = this.bodies.length * TRANSFORM_STRIDE;
    this.state = {
      tick: 0,
      previous: new Float32Array(size),
      current: new Float32Array(size),
      vehicles: this.vehicles.map((v) => v.state),
      events: [],
    };
    this.writeTransforms();
    this.state.previous.set(this.state.current);
  }

  step(commands: readonly Command[]): void {
    this.state.events.length = 0;
    this.state.previous.set(this.state.current);
    for (const command of commands) this.apply(command);
    for (let i = 0; i < SUBSTEPS; i++) {
      for (const vehicle of this.vehicles) vehicle.update(this.world.timestep);
      const before = this.vehicles.map((v) => v.body.linvel());
      this.world.step();
      this.vehicles.forEach((vehicle, v) => this.reportImpact(vehicle, before[v]!));
    }
    this.state.tick++;
    this.writeTransforms();
  }

  private apply(command: Command): void {
    const vehicle = this.vehicles[command.player];
    if (!vehicle) return;
    if (command.type === 'drive') vehicle.input = command.input;
    else this.reset(vehicle, command.toStart ?? false);
  }

  /** Puts a car back on the nearest road, facing whichever way along it was closer. */
  private reset(vehicle: Vehicle, toStart: boolean): void {
    const { spawn } = this.layout;
    const p = vehicle.body.translation();
    const forward = rotate({ x: 0, y: 0, z: -1 }, vehicle.body.rotation());
    const sideX = p.x < 0 ? -1 : 1;
    const sideZ = p.z < 0 ? -1 : 1;
    const lane = 3.2;
    if (toStart) vehicle.place({ x: spawn.x, y: 0.05, z: spawn.z }, spawn.turn);
    else if (Math.abs(Math.abs(p.x) - ROAD_X) < Math.abs(Math.abs(p.z) - ROAD_Z)) {
      const south = forward.z > 0;
      vehicle.place(
        { x: sideX * ROAD_X + (south ? lane : -lane), y: 0.1, z: clamp(p.z, 20 - END_Z, END_Z - 20) },
        south ? Math.PI : 0,
      );
    } else {
      const east = forward.x > 0;
      vehicle.place(
        { x: clamp(p.x, 20 - END_X, END_X - 20), y: 0.1, z: sideZ * ROAD_Z + (east ? -lane : lane) },
        east ? -Math.PI / 2 : Math.PI / 2,
      );
    }
    const index = this.vehicles.indexOf(vehicle);
    // No blending across the jump.
    this.writeTransforms();
    const o = index * TRANSFORM_STRIDE;
    this.state.previous.set(this.state.current.subarray(o, o + TRANSFORM_STRIDE), o);
  }

  private reportImpact(vehicle: Vehicle, before: { x: number; y: number; z: number }): void {
    const after = vehicle.body.linvel();
    const d = {
      x: after.x - before.x, y: after.y - before.y + 9.81 * this.world.timestep, z: after.z - before.z,
    };
    const strength = Math.sqrt(dot(d, d));
    if (strength < MIN_IMPACT) return;
    const p = vehicle.body.translation();
    // The push came from the side the car was thrown away from.
    this.state.events.push({
      type: 'impact', strength,
      x: p.x - (d.x / strength) * 1.4, y: p.y + 0.6, z: p.z - (d.z / strength) * 1.4,
    });
  }

  private addStatics(): void {
    const { layout, world } = this;
    const box = (x: number, y: number, z: number, hx: number, hy: number, hz: number, turn = 0) =>
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation(yawQuat(turn)).setFriction(0.4),
      );

    box(0, -0.5, 0, 200, 0.5, 200);
    for (const p of layout.pavements) {
      box((p.minX + p.maxX) / 2, KERB_HEIGHT / 2, (p.minZ + p.maxZ) / 2,
        (p.maxX - p.minX) / 2, KERB_HEIGHT / 2, (p.maxZ - p.minZ) / 2);
    }
    for (const b of layout.buildings) box(b.x, b.height / 2, b.z, b.width / 2, b.height / 2, b.depth / 2);
    for (const w of layout.walls) {
      box((w.minX + w.maxX) / 2, WALL_HEIGHT / 2, (w.minZ + w.maxZ) / 2,
        (w.maxX - w.minX) / 2, WALL_HEIGHT / 2, (w.maxZ - w.minZ) / 2);
    }
    for (const l of layout.lamps) box(l.x, LAMP_HEIGHT / 2, l.z, 0.09, LAMP_HEIGHT / 2, 0.09);
    for (const c of layout.parkedCars) box(c.x, 0.68, c.z, 0.86, 0.68, 2.1, c.turn);
    for (const b of layout.barriers) box(b.x, 0.45, b.z, 0.8, 0.45, 0.3, b.turn);
    for (const u of layout.utilityBoxes) box(u.x, KERB_HEIGHT + 0.56, u.z, 0.26, 0.56, 0.22, u.turn);

    const { ramp } = layout;
    const w = ramp.width / 2;
    const l = ramp.length / 2;
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array([
      -w, 0, l, w, 0, l, -w, 0, -l, w, 0, -l, -w, ramp.height, -l, w, ramp.height, -l,
    ]));
    if (hull) world.createCollider(hull.setTranslation(ramp.x, 0, ramp.z).setFriction(0.6));
  }

  private addLooseProps(): RAPIER.RigidBody[] {
    return this.layout.loose.map((item) => {
      const { half, mass } = LOOSE_BODIES[item.kind];
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(item.x, item.y, item.z).setRotation(yawQuat(item.turn))
          .setAngularDamping(0.4),
      );
      const shape = item.kind === 'crate'
        ? RAPIER.ColliderDesc.cuboid(...half)
        : RAPIER.ColliderDesc.cylinder(half[1], half[0]);
      this.world.createCollider(shape.setMass(mass).setFriction(0.6).setRestitution(0.2), body);
      return body;
    });
  }

  private writeTransforms(): void {
    const out = this.state.current;
    let o = 0;
    for (const body of this.bodies) {
      const p = body.translation();
      const q = body.rotation();
      out[o++] = p.x; out[o++] = p.y; out[o++] = p.z;
      out[o++] = q.x; out[o++] = q.y; out[o++] = q.z; out[o++] = q.w;
    }
  }
}
