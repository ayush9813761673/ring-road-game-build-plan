// Plain data that crosses the simulation boundary. A server can serialise all of it.

export type PlayerId = number;

export interface DriveInput {
  /** 0..1 each. Holding the brake at a standstill reverses. */
  throttle: number;
  brake: number;
  /** -1 full left, 1 full right. */
  steer: number;
  handbrake: boolean;
  horn: boolean;
}

export const NO_INPUT: Readonly<DriveInput> = { throttle: 0, brake: 0, steer: 0, handbrake: false, horn: false };

/** Something a player asked the simulation to do. Drive input holds until it is replaced. */
export type Command =
  | { type: 'drive'; player: PlayerId; input: DriveInput }
  /** Puts the car back on the nearest road, or where it started. */
  | { type: 'reset'; player: PlayerId; toStart?: boolean };

/** Things that happened during a tick, for sound and effects. */
export type SimEvent = { type: 'impact'; strength: number; x: number; y: number; z: number };

/** Floats per body in a transform buffer: position xyz, then quaternion xyzw. */
export const TRANSFORM_STRIDE = 7;

export interface WheelState {
  /** Distance from the mount down to the wheel centre. */
  drop: number;
  steerAngle: number;
  /** Rolling angle in radians. */
  rotation: number;
  grounded: boolean;
  /** Speed of the tyre sliding over the road, in m/s. Drives skid sound, marks and spray. */
  slide: number;
  contactX: number;
  contactY: number;
  contactZ: number;
}

export interface VehicleState {
  /** Signed forward speed and total speed, in m/s. */
  forwardSpeed: number;
  speed: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
  /** Angle between where the car points and where it goes, in radians. */
  slipAngle: number;
  rpm: number;
  /** -1 reverse, 1 and up forward. */
  gear: number;
  shifting: boolean;
  /** Engine load 0..1, after gear changes. */
  load: number;
  braking: boolean;
  handbrake: boolean;
  horn: boolean;
  wheels: WheelState[];
}

export interface SimState {
  tick: number;
  /** Body transforms after the previous tick and the latest one. Vehicles first, then loose props. */
  previous: Float32Array;
  current: Float32Array;
  vehicles: VehicleState[];
  /** Events from the latest tick only. */
  events: SimEvent[];
}
