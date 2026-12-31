import type { VehicleSpec } from './vehicles.ts';

export interface TuningSlider {
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  read: (spec: VehicleSpec) => number;
  write: (spec: VehicleSpec, value: number) => void;
}

/** Sliders in the tuning panel. They change the car while it drives. */
export const TUNING: TuningSlider[] = [
  { label: 'Power', hint: 'Engine torque', min: 120, max: 420, step: 5, read: (s) => s.engine.peakTorque, write: (s, v) => { s.engine.peakTorque = v; } },
  { label: 'Brakes', hint: 'Stopping force', min: 7000, max: 20000, step: 250, read: (s) => s.brakes.force, write: (s, v) => { s.brakes.force = v; } },
  { label: 'Front grip', hint: 'Higher turns in harder', min: 0.7, max: 1.7, step: 0.01, read: (s) => s.tyres.gripFront, write: (s, v) => { s.tyres.gripFront = v; } },
  { label: 'Rear grip', hint: 'Lower slides more easily', min: 0.7, max: 1.7, step: 0.01, read: (s) => s.tyres.gripRear, write: (s, v) => { s.tyres.gripRear = v; } },
  { label: 'Slide grip', hint: 'Grip left once sliding', min: 0.5, max: 1, step: 0.01, read: (s) => s.tyres.slideGrip, write: (s, v) => { s.tyres.slideGrip = v; } },
  { label: 'Drift angle', hint: 'How far sideways a held slide goes', min: 15, max: 60, step: 1, read: (s) => s.drift.angle, write: (s, v) => { s.drift.angle = v; } },
  { label: 'Drift help', hint: '0 spins out like a real car', min: 0, max: 14, step: 0.5, read: (s) => s.drift.hold, write: (s, v) => { s.drift.hold = v; } },
  { label: 'Counter-steer', hint: 'Front wheels turn into the slide', min: 0, max: 1, step: 0.05, read: (s) => s.steering.counterSteer, write: (s, v) => { s.steering.counterSteer = v; } },
  { label: 'Steering, slow', hint: 'Wheel angle in degrees', min: 20, max: 45, step: 1, read: (s) => s.steering.slowAngle, write: (s, v) => { s.steering.slowAngle = v; } },
  { label: 'Steering, fast', hint: 'Lower is calmer at speed', min: 4, max: 20, step: 0.5, read: (s) => s.steering.fastAngle, write: (s, v) => { s.steering.fastAngle = v; } },
  { label: 'Steering speed', hint: 'How quickly the wheels turn', min: 1, max: 8, step: 0.1, read: (s) => s.steering.turnRate, write: (s, v) => { s.steering.turnRate = v; } },
  { label: 'Stiffness', hint: 'Suspension, higher is firmer', min: 1.2, max: 3, step: 0.05, read: (s) => s.suspension.frequency, write: (s, v) => { s.suspension.frequency = v; } },
  { label: 'Body roll', hint: 'Lean in corners', min: 0, max: 1, step: 0.05, read: (s) => s.tyres.rollInfluence, write: (s, v) => { s.tyres.rollInfluence = v; } },
];
