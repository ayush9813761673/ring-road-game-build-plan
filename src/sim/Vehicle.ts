import RAPIER from '@dimforge/rapier3d-compat';
import type { VehicleSpec } from '../data/vehicles.ts';
import { addScaled, approach, clamp, cross, dot, lerp, normalize, rotate, yawQuat, type Vec3 } from './math.ts';
import { NO_INPUT, type DriveInput, type VehicleState, type WheelState } from './types.ts';

const GRAVITY = 9.81;
const DEG = Math.PI / 180;
/** Below this speed holding the brake selects reverse. */
const REVERSE_BELOW = 1.2;
/** How much heavier than a real wheel the spinning parts act, in kg at the tread. */
const WHEELSPIN_INERTIA = 90;
const MAX_WHEELSPIN = 14;

/** Share of peak grip at a slip angle, where `slip` is measured in peak slip angles. */
function gripCurve(slip: number, slideGrip: number): number {
  if (slip <= 1) return Math.sin((slip * Math.PI) / 2);
  return lerp(1, slideGrip, clamp((slip - 1) / 2.5, 0, 1));
}

/**
 * One car: a rigid body held up by four suspension rays, with tyre forces that
 * depend on load and slip. Weight transfer comes from the physics, not a script.
 * Forward is -z in the body's own space.
 */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly state: VehicleState;
  input: DriveInput = { ...NO_INPUT };
  /** Live reference, so the tuning panel can change it while driving. */
  readonly spec: VehicleSpec;

  private readonly world: RAPIER.World;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly compression = [0, 0, 0, 0];
  private steer = 0;
  private wheelspin = 0;
  private shiftTimer = 0;
  /** Stops the gearbox from hunting between two gears. */
  private shiftCooldown = 0;

  constructor(world: RAPIER.World, spec: VehicleSpec, position: Vec3, turn: number) {
    this.world = world;
    this.spec = spec;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setRotation(yawQuat(turn))
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    const [hx, hy, hz] = spec.halfExtents;
    const round = 0.12;
    world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(hx - round, hy - round, hz - round, round)
        .setTranslation(0, spec.boxHeight, 0)
        .setDensity(0)
        .setFriction(0.25)
        .setRestitution(0.15),
      this.body,
    );
    // Mass is set by hand so the centre of mass and spin resistance can be tuned.
    const m = spec.mass / 12;
    this.body.setAdditionalMassProperties(
      spec.mass,
      { x: 0, y: spec.centreOfMass, z: 0 },
      {
        x: m * (4 * hy * hy + 4 * hz * hz) * 1.05,
        y: m * (4 * hx * hx + 4 * hz * hz) * 1.05,
        z: m * (4 * hx * hx + 4 * hy * hy) * 1.5,
      },
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );

    const wheel = (): WheelState => ({
      drop: spec.suspension.travel * 0.6, steerAngle: 0, rotation: 0, grounded: false, slide: 0,
      contactX: 0, contactY: 0, contactZ: 0,
    });
    this.state = {
      forwardSpeed: 0, speed: 0, velocityX: 0, velocityY: 0, velocityZ: 0, slipAngle: 0,
      rpm: spec.engine.idleRpm, gear: 1, shifting: false, load: 0, braking: false, handbrake: false, horn: false,
      wheels: [wheel(), wheel(), wheel(), wheel()],
    };
  }

  /** Where wheel `i` hangs from, in body space. Order: front left, front right, rear left, rear right. */
  mount(i: number): Vec3 {
    const { wheels, suspension } = this.spec;
    // At rest the springs sag by g / w^2. Place the mounts so the body origin then sits on the ground.
    const sag = GRAVITY / (2 * Math.PI * suspension.frequency) ** 2;
    return {
      x: i % 2 === 0 ? -wheels.halfTrack : wheels.halfTrack,
      y: wheels.radius + suspension.travel - sag,
      z: i < 2 ? wheels.frontZ : wheels.rearZ,
    };
  }

  place(position: Vec3, turn: number): void {
    this.body.setTranslation(position, true);
    this.body.setRotation(yawQuat(turn), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = this.wheelspin = this.shiftTimer = 0;
    this.state.gear = 1;
  }

  /** Applies one substep of forces. Call before stepping the physics world. */
  update(dt: number): void {
    const { spec, state, input, body } = this;
    const rotation = body.rotation();
    const position = body.translation();
    const velocity = body.linvel();
    const up = rotate({ x: 0, y: 1, z: 0 }, rotation);
    const forward = rotate({ x: 0, y: 0, z: -1 }, rotation);
    const right = rotate({ x: 1, y: 0, z: 0 }, rotation);
    const forwardSpeed = dot(velocity, forward);
    const sideSpeed = dot(velocity, right);
    const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
    state.slipAngle = speed > 2 ? Math.atan2(sideSpeed, Math.abs(forwardSpeed)) : 0;

    // --- pedals and gears -----------------------------------------------------
    let throttle = clamp(input.throttle, 0, 1);
    let brake = clamp(input.brake, 0, 1);
    if (state.gear > 0 && brake > 0.1 && throttle < 0.1 && forwardSpeed < REVERSE_BELOW) state.gear = -1;
    if (state.gear < 0 && throttle > 0.1 && forwardSpeed > -REVERSE_BELOW) state.gear = 1;
    if (state.gear < 0) [throttle, brake] = [brake, throttle];
    const driveForce = this.updateEngine(throttle, forwardSpeed, dt);

    // --- steering ---------------------------------------------------------------
    const s = spec.steering;
    const target = clamp(input.steer, -1, 1);
    const returning = Math.abs(target) < Math.abs(this.steer) || target * this.steer < 0;
    this.steer = approach(this.steer, target, (returning ? s.returnRate : s.turnRate) * dt);
    const fast = clamp(speed / s.fastSpeed, 0, 1);
    const maxAngle = lerp(s.slowAngle, s.fastAngle, fast ** 0.4) * DEG;
    // In a slide the front wheels turn toward the direction of travel, like a driver letting the wheel run.
    const slideHelp = forwardSpeed > 4 ? state.slipAngle * s.counterSteer * clamp((speed - 4) / 6, 0, 1) : 0;
    const steerAngle = clamp(this.steer * maxAngle + slideHelp, -s.slowAngle * DEG, s.slowAngle * DEG);

    // --- suspension ---------------------------------------------------------------
    const { travel, frequency, damping, antiRoll } = spec.suspension;
    const radius = spec.wheels.radius;
    const omega = 2 * Math.PI * frequency;
    const cornerMass = spec.mass / 4;
    const stiffness = cornerMass * omega * omega;
    const damper = 2 * damping * cornerMass * omega;
    const loads = [0, 0, 0, 0];
    const contacts: (Vec3 | null)[] = [null, null, null, null];
    const normals: Vec3[] = [up, up, up, up];

    for (let i = 0; i < 4; i++) {
      const wheel = state.wheels[i]!;
      const mount = addScaled(position, rotate(this.mount(i), rotation), 1);
      this.ray.origin = mount;
      this.ray.dir = { x: -up.x, y: -up.y, z: -up.z };
      const hit = this.world.castRayAndGetNormal(
        this.ray, travel + radius, true, undefined, undefined, undefined, body,
      );
      wheel.grounded = hit !== null && dot(hit.normal, up) > 0.4;
      if (!hit || !wheel.grounded) {
        this.compression[i] = 0;
        wheel.drop = approach(wheel.drop, travel, dt * 2);
        wheel.slide = 0;
        continue;
      }
      const x = travel + radius - hit.timeOfImpact;
      this.compression[i] = x;
      wheel.drop = Math.max(hit.timeOfImpact - radius, 0);
      const contact = addScaled(mount, this.ray.dir as Vec3, hit.timeOfImpact);
      contacts[i] = contact;
      normals[i] = { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z };
      const closing = -dot(body.velocityAtPoint(contact), normals[i]!);
      const bumpStop = Math.max(x - travel * 0.8, 0) * stiffness * 6;
      loads[i] = x * stiffness + closing * damper + bumpStop;
    }
    for (const [a, b] of [[0, 1], [2, 3]] as const) {
      const difference = (this.compression[a]! - this.compression[b]!) * antiRoll;
      if (contacts[a]) loads[a] = loads[a]! + difference;
      if (contacts[b]) loads[b] = loads[b]! - difference;
    }

    // --- tyres ----------------------------------------------------------------------
    const { tyres } = spec;
    const downforce = spec.aero.downforce * speed * speed;
    let spinDemand = 0;
    let grounded = 0;
    for (let i = 0; i < 4; i++) {
      const contact = contacts[i];
      const load = clamp(loads[i]!, 0, spec.mass * GRAVITY * 2);
      const wheel = state.wheels[i]!;
      const isFront = i < 2;
      wheel.steerAngle = isFront ? steerAngle : 0;
      if (!contact) {
        wheel.rotation += (forwardSpeed / radius) * dt;
        continue;
      }
      grounded++;
      const normal = normals[i]!;
      body.applyImpulseAtPoint(
        { x: normal.x * load * dt, y: normal.y * load * dt, z: normal.z * load * dt }, contact, true,
      );
      if (load <= 0) continue;

      const cos = Math.cos(wheel.steerAngle);
      const sin = Math.sin(wheel.steerAngle);
      const heading = addScaled({ x: forward.x * cos, y: forward.y * cos, z: forward.z * cos }, right, sin);
      const side = normalize(cross(heading, normal));
      const roll = normalize(cross(normal, side));
      const v = body.velocityAtPoint(contact);
      const along = dot(v, roll);
      const across = dot(v, side);

      const grip = (isFront ? tyres.gripFront : tyres.gripRear) * (load + downforce / 4);
      const drive = (driveForce * (isFront ? 1 - spec.rearDrive : spec.rearDrive)) / 2;
      const braking = (brake * spec.brakes.force * (isFront ? spec.brakes.frontShare : 1 - spec.brakes.frontShare)) / 2;
      const locked = input.handbrake && !isFront;
      const powered = drive !== 0;
      const spin = powered ? this.wheelspin * Math.sign(driveForce) : 0;
      const wheelMass = load / GRAVITY;

      let forceAlong: number;
      let forceAcross: number;

      // Rolling tyre: sideways grip from the slip angle, sharing one grip budget with drive and brakes.
      const slip = Math.atan2(Math.abs(across), Math.max(Math.abs(along), 2.5)) / (tyres.peakSlip * DEG);
      const wanted = drive - Math.sign(along) * Math.min(braking + load * 0.014, (Math.abs(along) * wheelMass) / dt);
      const rollingAlong = clamp(wanted, -grip * 0.95, grip * 0.95);
      const budget = Math.sqrt(Math.max(1 - (rollingAlong / grip) ** 2, 0.12));
      const rollingAcross = -Math.sign(across) * Math.min(
        grip * gripCurve(slip, tyres.slideGrip) * budget,
        (Math.abs(across) * wheelMass * 0.6) / dt,
      );
      if (powered) spinDemand = Math.max(spinDemand, Math.abs(drive) - grip * 0.95);

      // Sliding tyre (locked or spinning): grip points straight against the sliding direction.
      const slideAlong = locked ? along : -spin;
      const slideSpeed = Math.hypot(slideAlong, across);
      const sliding = locked ? 1 : clamp((Math.abs(spin) - 1) / 4, 0, 1);
      if (sliding > 0 && !locked) {
        // Not strictly physical: a spinning tyre keeps pushing forward however far the car is
        // sideways. That is what lets a slide be held on the throttle.
        const push = Math.sign(spin) * grip * tyres.slideGrip * 0.95;
        const bite = Math.min(grip * tyres.slideGrip * spec.drift.sideGrip, (Math.abs(across) * wheelMass * 0.6) / dt)
          * clamp(Math.abs(across) / 2.5, 0, 1);
        forceAlong = lerp(rollingAlong, push, sliding);
        forceAcross = lerp(rollingAcross, -Math.sign(across) * bite, sliding);
      } else if (sliding > 0 && slideSpeed > 0.05) {
        const limit = Math.min(grip * tyres.slideGrip, (slideSpeed * wheelMass * 0.6) / dt);
        forceAlong = lerp(rollingAlong, (-slideAlong / slideSpeed) * limit, sliding);
        forceAcross = lerp(rollingAcross, (-across / slideSpeed) * limit, sliding);
      } else {
        forceAlong = rollingAlong;
        forceAcross = rollingAcross;
      }

      // Raising the point where the force acts reduces body roll.
      const lift = spec.centreOfMass * (1 - tyres.rollInfluence);
      body.applyImpulseAtPoint(
        {
          x: (roll.x * forceAlong + side.x * forceAcross) * dt,
          y: (roll.y * forceAlong + side.y * forceAcross) * dt,
          z: (roll.z * forceAlong + side.z * forceAcross) * dt,
        },
        addScaled(contact, up, lift),
        true,
      );

      wheel.rotation += locked ? 0 : ((along + spin) / radius) * dt;
      const sideSlide = slip > 1 ? Math.abs(across) : 0;
      wheel.slide = locked ? slideSpeed : Math.hypot(Math.max(Math.abs(spin) - 0.8, 0), sideSlide);
      wheel.contactX = contact.x;
      wheel.contactY = contact.y;
      wheel.contactZ = contact.z;
    }

    this.wheelspin = clamp(
      this.wheelspin + (spinDemand > 0 ? spinDemand / WHEELSPIN_INERTIA : -26) * dt, 0, MAX_WHEELSPIN,
    );
    if (input.handbrake) this.wheelspin = 0;

    // --- body -------------------------------------------------------------------------
    const drag = spec.aero.drag * speed * dt;
    body.applyImpulse({ x: -velocity.x * drag, y: 0, z: -velocity.z * drag }, true);
    const w = body.angvel();
    if (grounded >= 2) {
      const yaw = dot(w, up);
      // Extra resistance only while the slide is growing, so recovering is never held back.
      const past = Math.abs(state.slipAngle) / (spec.drift.angle * DEG) - 0.65;
      const growing = yaw * state.slipAngle > 0 && speed > 4;
      const hold = growing ? spec.drift.hold * clamp(past / 0.35, 0, 2) : 0;
      const resist = 1 - Math.exp(-(spec.yawDamping + hold) * dt);
      body.setAngvel(addScaled(w, up, -yaw * resist), true);
    } else if (up.y > 0.3) {
      // In the air, ease toward level so jumps land on the wheels.
      const level = cross(up, { x: 0, y: 1, z: 0 });
      const steady = 1 - Math.exp(-1.2 * dt);
      body.setAngvel(addScaled(addScaled(w, w, -steady), level, 3 * dt), true);
    }

    state.forwardSpeed = forwardSpeed;
    state.speed = speed;
    state.velocityX = velocity.x;
    state.velocityY = velocity.y;
    state.velocityZ = velocity.z;
    state.braking = brake > 0.05;
    state.handbrake = input.handbrake;
    state.horn = input.horn;
  }

  /** Works out rpm and gear, and returns the force at the driven wheels (negative in reverse). */
  private updateEngine(throttle: number, forwardSpeed: number, dt: number): number {
    const { engine, gearbox, wheels } = this.spec;
    const { state } = this;
    this.shiftTimer = Math.max(this.shiftTimer - dt, 0);
    this.shiftCooldown = Math.max(this.shiftCooldown - dt, 0);

    const ratio = (gear: number) => (gear < 0 ? gearbox.reverse : gearbox.ratios[gear - 1]!) * gearbox.final;
    const wheelSpeed = Math.abs(forwardSpeed) + this.wheelspin;
    const rpmIn = (gear: number) => (wheelSpeed / wheels.radius) * ratio(gear) * (30 / Math.PI);

    if (state.gear > 0 && this.shiftTimer === 0 && this.shiftCooldown === 0) {
      const shiftUpAt = lerp(engine.redlineRpm * 0.5, engine.redlineRpm * 0.97, throttle);
      const shiftDownAt = lerp(engine.redlineRpm * 0.25, engine.redlineRpm * 0.52, throttle);
      const sliding = Math.abs(state.slipAngle) > 0.25 || this.input.handbrake;
      let next = state.gear;
      // Hold the gear in a slide, so a shift doesn't upset the car.
      if (rpmIn(state.gear) > shiftUpAt && state.gear < gearbox.ratios.length && !sliding) next++;
      else if (state.gear > 1 && rpmIn(state.gear) < shiftDownAt
        && rpmIn(state.gear - 1) < engine.redlineRpm * 0.9) next--;
      if (next !== state.gear) {
        state.gear = next;
        this.shiftTimer = gearbox.shiftSeconds;
        this.shiftCooldown = 0.45;
      }
    }

    const coupled = rpmIn(state.gear);
    // The clutch slips when pulling away, so the engine can rev above the wheels.
    const launch = engine.idleRpm + throttle * 2400;
    const targetRpm = this.input.handbrake
      ? lerp(engine.idleRpm, engine.redlineRpm * 0.85, throttle)
      : Math.max(coupled, coupled < launch ? launch : 0, engine.idleRpm);
    state.rpm += (Math.min(targetRpm, engine.redlineRpm * 1.02) - state.rpm) * (1 - Math.exp(-14 * dt));
    state.shifting = this.shiftTimer > 0;

    const clutch = state.shifting || this.input.handbrake ? 0 : 1;
    state.load = throttle * (state.shifting ? 0.1 : 1);
    if (coupled > engine.redlineRpm * 1.02) return 0;
    const torque = this.torqueAt(Math.max(coupled, launch * 0.8)) * throttle;
    const engineBrake = throttle < 0.05 && Math.abs(forwardSpeed) > 1.5
      ? Math.sign(forwardSpeed) * 28 * clamp(coupled / 4000, 0, 1.4) : 0;
    const direction = state.gear < 0 ? -1 : 1;
    return ((torque * direction - engineBrake) * ratio(state.gear) * clutch * 0.9) / wheels.radius;
  }

  private torqueAt(rpm: number): number {
    const { torqueCurve, peakTorque } = this.spec.engine;
    for (let i = 1; i < torqueCurve.length; i++) {
      const [r1, t1] = torqueCurve[i]!;
      if (rpm > r1) continue;
      const [r0, t0] = torqueCurve[i - 1]!;
      return peakTorque * lerp(t0, t1, (rpm - r0) / (r1 - r0));
    }
    return 0;
  }
}
