/** Everything that makes one vehicle drive differently from another. SI units unless noted. */
export interface VehicleSpec {
  name: string;
  mass: number;
  /** Half width, height and length of the collision box. */
  halfExtents: [number, number, number];
  /** Height of the box centre above the body origin (the origin is on the ground plane at rest). */
  boxHeight: number;
  /** Height of the centre of mass above the ground. Lower rolls less. */
  centreOfMass: number;
  wheels: { radius: number; width: number; halfTrack: number; frontZ: number; rearZ: number };
  suspension: {
    /** Wheel travel from full droop to the bump stop. */
    travel: number;
    /** Natural frequency in Hz. Higher is stiffer. */
    frequency: number;
    /** 1 stops bouncing at once, lower keeps some float. */
    damping: number;
    /** Resistance to leaning in corners. */
    antiRoll: number;
  };
  engine: {
    idleRpm: number;
    redlineRpm: number;
    peakTorque: number;
    /** [rpm, share of peak torque] points, joined by straight lines. */
    torqueCurve: [number, number][];
  };
  gearbox: { ratios: number[]; reverse: number; final: number; shiftSeconds: number };
  /** Share of engine force sent to the rear wheels. 1 is rear-wheel drive. */
  rearDrive: number;
  brakes: { force: number; frontShare: number };
  tyres: {
    gripFront: number;
    gripRear: number;
    /** Slip angle in degrees where grip peaks. */
    peakSlip: number;
    /** Share of peak grip left once sliding. Higher makes drifts easier to hold. */
    slideGrip: number;
    /** 0 applies cornering force at the centre of mass (no body roll), 1 at the road. */
    rollInfluence: number;
  };
  steering: {
    /** Largest wheel angle in degrees when slow, and at `fastSpeed`. */
    slowAngle: number;
    fastAngle: number;
    fastSpeed: number;
    /** How quickly the wheels turn in and centre, in full locks per second. */
    turnRate: number;
    returnRate: number;
    /** 0..1, how much the front wheels turn into a slide by themselves. */
    counterSteer: number;
  };
  drift: {
    /** Slip angle in degrees the car settles at in a held slide. Past it, spinning around gets hard. */
    angle: number;
    /** How firmly it is held to that angle. 0 spins out like a real car. */
    hold: number;
    /** Share of sideways grip the driven tyres keep while spinning. Lower slides wider. */
    sideGrip: number;
  };
  /** Resistance to spinning around. */
  yawDamping: number;
  aero: { drag: number; downforce: number };
}

export const VEHICLES = {
  chituwa: {
    name: 'Yantra Chituwa',
    mass: 1180,
    halfExtents: [0.8, 0.42, 1.98],
    boxHeight: 0.68,
    centreOfMass: 0.46,
    wheels: { radius: 0.32, width: 0.21, halfTrack: 0.72, frontZ: -1.25, rearZ: 1.25 },
    suspension: { travel: 0.26, frequency: 1.75, damping: 0.42, antiRoll: 9000 },
    engine: {
      idleRpm: 900,
      redlineRpm: 7200,
      peakTorque: 235,
      torqueCurve: [[0, 0.5], [1000, 0.62], [2500, 0.85], [4200, 1], [5800, 0.96], [6800, 0.82], [7400, 0.4]],
    },
    gearbox: { ratios: [3.4, 2.15, 1.55, 1.2, 0.98], reverse: 3.2, final: 4.3, shiftSeconds: 0.16 },
    rearDrive: 1,
    brakes: { force: 13500, frontShare: 0.62 },
    tyres: { gripFront: 1.12, gripRear: 1.08, peakSlip: 8, slideGrip: 0.82, rollInfluence: 0.55 },
    steering: {
      slowAngle: 35, fastAngle: 9, fastSpeed: 32, turnRate: 3.4, returnRate: 5, counterSteer: 0.6,
    },
    drift: { angle: 36, hold: 7, sideGrip: 0.55 },
    yawDamping: 0.9,
    aero: { drag: 0.62, downforce: 1.1 },
  },
} satisfies Record<string, VehicleSpec>;

export type VehicleId = keyof typeof VEHICLES;
