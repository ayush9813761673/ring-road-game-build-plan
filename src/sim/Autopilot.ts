import { ROAD_X, ROAD_Z } from '../world/block.ts';
import { clamp, rotate } from './math.ts';
import { TRANSFORM_STRIDE, type DriveInput, type SimState } from './types.ts';

const LANE = 3;
/** Clockwise laps of the block in the left-hand (outside) lane, cutting the corners slightly. */
const ROUTE: [number, number][] = [
  [-ROAD_X - LANE, -ROAD_Z + 14], [-ROAD_X + 12, -ROAD_Z - LANE],
  [ROAD_X - 14, -ROAD_Z - LANE], [ROAD_X + LANE, -ROAD_Z + 12],
  [ROAD_X + LANE, ROAD_Z - 14], [ROAD_X - 12, ROAD_Z + LANE],
  [-ROAD_X + 14, ROAD_Z + LANE], [-ROAD_X - LANE, ROAD_Z - 12],
];

/** Drives steady laps. The benchmark and the physics tests use it. */
export class Autopilot {
  laps = 0;
  private next = 0;
  private readonly topSpeed: number;
  private readonly cornerSpeed: number;

  constructor(topSpeed = 19, cornerSpeed = 9.5) {
    this.topSpeed = topSpeed;
    this.cornerSpeed = cornerSpeed;
  }

  drive(state: SimState, vehicle: number): DriveInput {
    const o = vehicle * TRANSFORM_STRIDE;
    const t = state.current;
    const x = t[o]!;
    const z = t[o + 2]!;
    let [tx, tz] = ROUTE[this.next]!;
    if (Math.hypot(tx - x, tz - z) < 8) {
      this.next = (this.next + 1) % ROUTE.length;
      if (this.next === 0) this.laps++;
      [tx, tz] = ROUTE[this.next]!;
    }
    const q = { x: t[o + 3]!, y: t[o + 4]!, z: t[o + 5]!, w: t[o + 6]! };
    const forward = rotate({ x: 0, y: 0, z: -1 }, q);
    const right = rotate({ x: 1, y: 0, z: 0 }, q);
    const dx = tx - x;
    const dz = tz - z;
    const angle = Math.atan2(dx * right.x + dz * right.z, dx * forward.x + dz * forward.z);
    // Even waypoints start a corner, odd ones start a straight.
    const distance = Math.hypot(dx, dz);
    const intoCorner = this.next % 2 === 0;
    const limit = intoCorner ? Math.sqrt(this.cornerSpeed ** 2 + 2 * 5 * Math.max(distance - 6, 0)) : this.cornerSpeed;
    const speed = state.vehicles[vehicle]!.forwardSpeed;
    const error = Math.min(limit, this.topSpeed) - speed;
    return {
      steer: clamp(angle * 2.2, -1, 1),
      throttle: clamp(error * 0.35, 0, 0.8),
      brake: clamp(-error * 0.25, 0, 0.7),
      handbrake: false,
      horn: false,
    };
  }
}
