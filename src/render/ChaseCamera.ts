import * as THREE from 'three/webgpu';
import { CAMERA } from '../data/camera.ts';
import type { VehicleState } from '../sim/types.ts';
import type { Building } from '../world/block.ts';

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Follows the car, swings wide in slides, widens with speed and never enters a wall. */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(CAMERA.fov, 16 / 9, 0.1, 400);
  readonly velocity = new THREE.Vector3();
  private readonly buildings: Building[];
  private readonly target = new THREE.Vector3();
  private readonly last = new THREE.Vector3();
  private yaw = 0;
  private lift = 0;
  private surge = 0;
  private lastSpeed = 0;
  private trauma = 0;
  private clock = 0;
  private reach = CAMERA.distance;
  /** Free look from the mouse, right stick or a finger. */
  private orbitYaw = 0;
  private orbitPitch = 0;
  private idle = 10;

  constructor(buildings: Building[]) {
    this.buildings = buildings;
  }

  look(yaw: number, pitch: number): void {
    if (yaw === 0 && pitch === 0) return;
    this.orbitYaw = wrap(this.orbitYaw + yaw);
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + pitch, -0.25, 0.9);
    this.idle = 0;
  }

  bump(strength: number): void {
    this.trauma = Math.min(this.trauma + strength * 0.11, 1);
  }

  /** Jumps straight behind the car, after a reset. */
  snap(position: THREE.Vector3, heading: number): void {
    this.yaw = heading;
    this.orbitYaw = this.orbitPitch = this.trauma = 0;
    this.target.copy(position);
    this.lift = position.y;
    this.idle = 10;
  }

  update(position: THREE.Vector3, heading: number, state: VehicleState, lookBack: boolean, seconds: number): void {
    const ease = (rate: number) => 1 - Math.exp(-rate * seconds);
    this.clock += seconds;

    // Aim between where the car points and where it is going, so a slide shows the car's side.
    let aim = heading;
    if (state.forwardSpeed > 3) {
      const travel = Math.atan2(-state.velocityX, -state.velocityZ);
      const share = CAMERA.followTravel * THREE.MathUtils.smoothstep(state.speed, 3, 9);
      aim = heading + wrap(travel - heading) * share;
    }
    const follow = CAMERA.turnFollow * THREE.MathUtils.lerp(0.55, 1, THREE.MathUtils.smoothstep(state.speed, 1, 12));
    this.yaw = wrap(this.yaw + wrap(aim - this.yaw) * ease(follow));

    // Free look returns by itself once driving.
    this.idle += seconds;
    if (this.idle > 1.2 && state.speed > 3) {
      this.orbitYaw *= 1 - ease(2.5);
      this.orbitPitch *= 1 - ease(2.5);
    }

    this.target.set(position.x, 0, position.z);
    this.lift += (position.y - this.lift) * ease(9);
    // Hang back under power, close in under braking.
    const push = seconds > 0 ? (state.forwardSpeed - this.lastSpeed) / Math.max(seconds, 1 / 240) : 0;
    this.lastSpeed = state.forwardSpeed;
    this.surge += (THREE.MathUtils.clamp(push * 0.055, -0.55, 0.5) - this.surge) * ease(2.6);

    const yaw = this.yaw + this.orbitYaw + (lookBack ? Math.PI : 0);
    const pitch = Math.atan2(CAMERA.height - CAMERA.lookHeight, CAMERA.distance) + this.orbitPitch;
    const fast = THREE.MathUtils.clamp(state.speed / CAMERA.fovSpeed, 0, 1);
    const distance = CAMERA.distance + this.surge - fast * 0.5;
    const pivot = new THREE.Vector3(this.target.x, this.lift + CAMERA.lookHeight, this.target.z);
    const back = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch),
    );
    // Pull in at once when something is in the way, drift back out slowly.
    const free = this.clearance(pivot, back, distance);
    this.reach = free < this.reach ? free : this.reach + (free - this.reach) * ease(3);

    const eye = pivot.clone().addScaledVector(back, this.reach);
    eye.y = Math.max(eye.y, 0.35);
    const ahead = CAMERA.lookAhead * Math.cos(this.orbitYaw) * (lookBack ? -1 : 1);
    const lookAt = new THREE.Vector3(
      pivot.x - Math.sin(this.yaw) * ahead, pivot.y, pivot.z - Math.cos(this.yaw) * ahead,
    );

    this.trauma = Math.max(this.trauma - seconds * 1.6, 0);
    const shake = (this.trauma ** 2 * 0.05 + fast ** 2 * 0.0028) * CAMERA.shake;
    const noise = (seed: number) => Math.sin(this.clock * 31 + seed) * 0.6 + Math.sin(this.clock * 53.7 + seed * 2.3) * 0.4;

    this.camera.position.copy(eye);
    this.camera.lookAt(lookAt);
    this.camera.rotateX(noise(1) * shake);
    this.camera.rotateY(noise(7) * shake);
    this.camera.rotateZ(noise(13) * shake - THREE.MathUtils.clamp(state.slipAngle, -0.6, 0.6) * 0.045);

    // Tall phone screens need a wider view to keep the road in frame.
    const tall = this.camera.aspect < 1 ? 12 : 0;
    const fov = THREE.MathUtils.lerp(CAMERA.fov, CAMERA.fovFast, fast ** 1.25) + tall;
    this.camera.fov += (fov - this.camera.fov) * ease(5);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    if (seconds > 0) {
      this.velocity.copy(eye).sub(this.last).divideScalar(seconds);
      if (this.velocity.lengthSq() > 90 * 90) this.velocity.set(0, 0, 0); // a jump, not movement
    }
    this.last.copy(eye);
  }

  /** Distance the camera can move back before it reaches a building. */
  private clearance(from: THREE.Vector3, direction: THREE.Vector3, wanted: number): number {
    const margin = 0.35;
    let nearest = wanted;
    for (const b of this.buildings) {
      if (from.y + direction.y * wanted > b.height) continue;
      let enter = 0;
      let leave = wanted;
      for (const [p, d, centre, half] of [
        [from.x, direction.x, b.x, b.width / 2 + margin], [from.z, direction.z, b.z, b.depth / 2 + margin],
      ] as const) {
        if (Math.abs(d) < 1e-5) {
          if (Math.abs(p - centre) > half) leave = -1;
          continue;
        }
        const t1 = (centre - half - p) / d;
        const t2 = (centre + half - p) / d;
        enter = Math.max(enter, Math.min(t1, t2));
        leave = Math.min(leave, Math.max(t1, t2));
      }
      if (enter < leave) nearest = Math.min(nearest, enter);
    }
    return Math.max(nearest, 0.9);
  }
}
