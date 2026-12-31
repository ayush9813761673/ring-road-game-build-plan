// Plain data that crosses the simulation boundary. A server can serialise all of it.

/** Something a player asked the simulation to do on a given tick. */
export type Command = { type: 'blast'; x: number; z: number; strength: number };

export interface SimConfig {
  seed: number;
  crateCount: number;
}

/** Floats per body in a transform buffer: position xyz, then quaternion xyzw. */
export const TRANSFORM_STRIDE = 7;

export interface SimState {
  tick: number;
  /** Body transforms after the previous tick and after the latest one, for interpolation. */
  previous: Float32Array;
  current: Float32Array;
}
