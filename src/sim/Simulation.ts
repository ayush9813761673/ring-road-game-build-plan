import RAPIER from '@dimforge/rapier3d-compat';
import { createRandom } from './random.ts';
import { TRANSFORM_STRIDE, type Command, type SimConfig, type SimState } from './types.ts';

export const TICK_RATE = 60;
export const TICK_SECONDS = 1 / TICK_RATE;

/** Half the edge length of a crate, in metres. */
export const CRATE_HALF_SIZE = 0.5;

/**
 * The game world with no rendering, DOM or clock. The same class runs in the
 * browser and in Node: commands go in, one fixed tick runs, transforms come out.
 */
export class Simulation {
  readonly state: SimState;
  private readonly world: RAPIER.World;
  private readonly bodies: RAPIER.RigidBody[] = [];

  static async create(config: SimConfig): Promise<Simulation> {
    await RAPIER.init();
    return new Simulation(config);
  }

  private constructor(config: SimConfig) {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = TICK_SECONDS;

    this.world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));

    const random = createRandom(config.seed);
    for (let i = 0; i < config.crateCount; i++) {
      const layer = Math.floor(i / 16);
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(
            ((i % 4) - 1.5) * 1.3 + (random() - 0.5) * 0.4,
            2 + layer * 1.4,
            ((Math.floor(i / 4) % 4) - 1.5) * 1.3 + (random() - 0.5) * 0.4,
          )
          .setRotation({ x: 0, y: Math.sin(random()), z: 0, w: 1 }),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(CRATE_HALF_SIZE, CRATE_HALF_SIZE, CRATE_HALF_SIZE)
          .setDensity(120)
          .setFriction(0.7),
        body,
      );
      this.bodies.push(body);
    }

    this.state = {
      tick: 0,
      previous: new Float32Array(this.bodies.length * TRANSFORM_STRIDE),
      current: new Float32Array(this.bodies.length * TRANSFORM_STRIDE),
    };
    this.writeTransforms(this.state.current);
    this.state.previous.set(this.state.current);
  }

  step(commands: readonly Command[]): void {
    for (const command of commands) this.apply(command);
    this.world.step();
    this.state.tick++;
    this.state.previous.set(this.state.current);
    this.writeTransforms(this.state.current);
  }

  private apply(command: Command): void {
    for (const body of this.bodies) {
      const p = body.translation();
      const dx = p.x - command.x;
      const dz = p.z - command.z;
      const distance = Math.hypot(dx, p.y, dz);
      const impulse = (command.strength * body.mass()) / (1 + distance);
      const flat = Math.max(Math.hypot(dx, dz), 0.01);
      body.applyImpulse(
        { x: (dx / flat) * impulse, y: impulse, z: (dz / flat) * impulse },
        true,
      );
    }
  }

  private writeTransforms(out: Float32Array): void {
    let o = 0;
    for (const body of this.bodies) {
      const p = body.translation();
      const q = body.rotation();
      out[o++] = p.x;
      out[o++] = p.y;
      out[o++] = p.z;
      out[o++] = q.x;
      out[o++] = q.y;
      out[o++] = q.z;
      out[o++] = q.w;
    }
  }
}
