import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FixedLoop } from '../src/sim/FixedLoop.ts';
import { Simulation, TICK_SECONDS } from '../src/sim/Simulation.ts';
import { TRANSFORM_STRIDE } from '../src/sim/types.ts';

const config = { seed: 7, crateCount: 32 };

test('runs in Node and crates settle on the ground', async () => {
  const sim = await Simulation.create(config);
  for (let i = 0; i < 600; i++) sim.step([]);
  assert.equal(sim.state.tick, 600);
  for (let i = 0; i < config.crateCount; i++) {
    const y = sim.state.current[i * TRANSFORM_STRIDE + 1]!;
    assert.ok(y > 0.4 && y < 5, `crate ${i} at y=${y}`);
  }
});

test('same seed and commands give the same result', async () => {
  const run = async () => {
    const sim = await Simulation.create(config);
    for (let i = 0; i < 240; i++) {
      sim.step(i === 120 ? [{ type: 'blast', x: 0, z: 0, strength: 8 }] : []);
    }
    return [...sim.state.current];
  };
  assert.deepEqual(await run(), await run());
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

test('simulation code never imports rendering or touches the DOM', () => {
  const dir = new URL('../src/sim/', import.meta.url);
  for (const file of readdirSync(dir)) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(source, /from '(three|\.\.\/render|\.\.\/ui)/, file);
    assert.doesNotMatch(source, /\b(window|document|performance)\./, file);
  }
});
