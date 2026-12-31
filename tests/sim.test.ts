import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { VEHICLES } from '../src/data/vehicles.ts';
import { Autopilot } from '../src/sim/Autopilot.ts';
import { FixedLoop } from '../src/sim/FixedLoop.ts';
import { Simulation, TICK_SECONDS } from '../src/sim/Simulation.ts';
import { NO_INPUT, TRANSFORM_STRIDE, type DriveInput } from '../src/sim/types.ts';
import { createBlock, type BlockLayout } from '../src/world/block.ts';

const block = createBlock(5);
const DEGREES = 180 / Math.PI;
/** An empty plain, for measuring the car alone. */
const plain: BlockLayout = {
  ...block, pavements: [], buildings: [], signs: [], lamps: [], walls: [], parkedCars: [], barriers: [],
  utilityBoxes: [], loose: [], ramp: { ...block.ramp, x: 190, z: -190 }, spawn: { x: 0, z: 180, turn: 0 },
};

async function start(layout: BlockLayout = plain) {
  const sim = await Simulation.create({ layout, vehicles: [structuredClone(VEHICLES.chituwa)] });
  const car = sim.state.vehicles[0]!;
  return {
    sim, car,
    height: () => sim.state.current[1]!,
    drive(seconds: number, input: Partial<DriveInput>, each?: () => void) {
      for (let i = 0; i < seconds * 60; i++) {
        sim.step([{ type: 'drive', player: 0, input: { ...NO_INPUT, ...input } }]);
        each?.();
      }
    },
  };
}

test('the car rests on its springs without creeping', async () => {
  const { car, drive, height } = await start();
  drive(3, {});
  assert.ok(car.speed < 0.05, `speed ${car.speed}`);
  assert.ok(Math.abs(height()) < 0.03, `height ${height()}`);
  assert.ok(car.wheels.every((w) => w.grounded));
});

test('acceleration and braking are in a believable range', async () => {
  const { car, drive } = await start();
  let seconds = 0;
  while (car.forwardSpeed * 3.6 < 100 && seconds < 20) { drive(0.1, { throttle: 1 }); seconds += 0.1; }
  assert.ok(seconds > 6 && seconds < 10, `0-100 km/h in ${seconds.toFixed(1)} s`);
  let braking = 0;
  while (car.speed > 1 && braking < 10) { drive(0.1, { brake: 1 }); braking += 0.1; }
  assert.ok(braking > 2 && braking < 4, `100-0 km/h in ${braking.toFixed(1)} s`);
});

test('a handbrake turn becomes a slide that holds on the throttle and recovers', async () => {
  const { car, drive } = await start();
  drive(3.2, { throttle: 1 });
  drive(0.7, { steer: 1, handbrake: true });
  drive(1, { steer: 0.2, throttle: 1 });
  let least = Infinity;
  let most = 0;
  drive(1.5, { steer: 0.2, throttle: 1 }, () => {
    const angle = Math.abs(car.slipAngle) * DEGREES;
    least = Math.min(least, angle);
    most = Math.max(most, angle);
  });
  assert.ok(least > 14 && most < 50, `slip angle ${least.toFixed(0)}-${most.toFixed(0)} degrees`);
  assert.ok(car.speed > 6, `speed ${car.speed.toFixed(1)}`);
  drive(2, { throttle: 0.4 });
  assert.ok(Math.abs(car.slipAngle) * DEGREES < 4, 'straightens up');
});

test('holding the brake at a standstill reverses, and the throttle drives off again', async () => {
  const { car, drive } = await start();
  drive(2, { brake: 1 });
  assert.ok(car.forwardSpeed < -3 && car.gear === -1);
  drive(3, { throttle: 1 });
  assert.ok(car.forwardSpeed > 3 && car.gear > 0);
});

test('the ramp throws the car and it lands upright', async () => {
  const { sim, car, drive, height } = await start({ ...block, loose: [], spawn: { x: block.ramp.x, z: 46, turn: 0 } });
  let highest = 0;
  let air = 0;
  const watch = () => {
    highest = Math.max(highest, height());
    if (car.wheels.every((w) => !w.grounded)) air++;
  };
  drive(5.6, { throttle: 1 }, watch);
  drive(1.8, { brake: 0.4 }, watch);
  const t = sim.state.current;
  const upright = 1 - 2 * (t[3]! ** 2 + t[5]! ** 2);
  assert.ok(highest > 0.9 && highest < 4, `height ${highest.toFixed(2)}`);
  assert.ok(air > 15, `${air} ticks in the air`);
  assert.ok(upright > 0.9, `upright ${upright.toFixed(2)}`);
});

test('autopilot laps the block without touching anything', async () => {
  const { sim } = await start(block);
  const pilot = new Autopilot();
  let hits = 0;
  for (let i = 0; i < 60 * 60; i++) {
    sim.step([{ type: 'drive', player: 0, input: pilot.drive(sim.state, 0) }]);
    hits += sim.state.events.length;
  }
  assert.ok(pilot.laps >= 1, `${pilot.laps} laps`);
  assert.equal(hits, 0);
});

test('hitting a building reports an impact, and reset returns the car to the road', async () => {
  const { sim, car, drive } = await start({ ...block, spawn: { x: 40, z: 47.5, turn: Math.PI } });
  let strongest = 0;
  drive(3, { throttle: 1 }, () => {
    for (const event of sim.state.events) strongest = Math.max(strongest, event.strength);
  });
  assert.ok(strongest > 3, `strongest ${strongest.toFixed(1)}`);
  sim.step([{ type: 'reset', player: 0 }]);
  assert.ok(car.speed < 20);
  drive(1, {});
  assert.ok(Math.abs(Math.abs(sim.state.current[2]!) - 47.5) < 7.5);
});

test('same commands give the same result', async () => {
  const run = async () => {
    const { sim, drive } = await start(block);
    drive(2, { throttle: 1 });
    drive(1, { steer: -1, handbrake: true });
    return [...sim.state.current];
  };
  assert.deepEqual(await run(), await run());
});

test('loose props settle where they were placed', async () => {
  const { sim, drive } = await start(block);
  drive(4, {});
  block.loose.forEach((item, i) => {
    const o = (i + 1) * TRANSFORM_STRIDE;
    const moved = Math.hypot(sim.state.current[o]! - item.x, sim.state.current[o + 2]! - item.z);
    assert.ok(moved < 0.25, `${item.kind} ${i} moved ${moved.toFixed(2)} m`);
  });
});

test('fixed loop runs whole ticks and caps catch-up', () => {
  const loop = new FixedLoop();
  let ticks = 0;
  const alpha = loop.advance(TICK_SECONDS * 2.5, () => ticks++);
  assert.equal(ticks, 2);
  assert.ok(Math.abs(alpha - 0.5) < 1e-6);
  ticks = 0;
  assert.ok(loop.advance(10, () => ticks++) < 1);
  assert.equal(ticks, 5);
});

test('simulation and world code never import rendering or touch the DOM', () => {
  for (const folder of ['sim', 'world']) {
    const dir = new URL(`../src/${folder}/`, import.meta.url);
    for (const file of readdirSync(dir)) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      assert.doesNotMatch(source, /from '(three|\.\.\/(render|ui|audio|input))/, file);
      assert.doesNotMatch(source, /\b(window|document|performance)\./, file);
      assert.doesNotMatch(source, /Math\.random/, file);
    }
  }
});
