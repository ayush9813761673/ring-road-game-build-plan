import * as THREE from 'three/webgpu';
import { GameAudio } from './audio/GameAudio.ts';
import {
  BENCHMARK_GIVE_UP_SECONDS, BENCHMARK_MEASURE_SECONDS, BENCHMARK_WARMUP_SECONDS, DESKTOP_BENCHMARK, PHONE_BENCHMARK,
} from './data/benchmark.ts';
import { QUALITY, QUALITY_NAMES, type QualityName } from './data/quality.ts';
import { VEHICLES } from './data/vehicles.ts';
import { Controls } from './input/Controls.ts';
import { TouchPad } from './input/TouchPad.ts';
import { loadAssets } from './render/assets.ts';
import { BlockScene } from './render/BlockScene.ts';
import { CarModel } from './render/car/CarModel.ts';
import { ChaseCamera } from './render/ChaseCamera.ts';
import { createRenderer } from './render/createRenderer.ts';
import { Pipeline } from './render/Pipeline.ts';
import { TyreEffects } from './render/TyreEffects.ts';
import { Weather } from './render/Weather.ts';
import { Autopilot } from './sim/Autopilot.ts';
import { FixedLoop } from './sim/FixedLoop.ts';
import { Simulation } from './sim/Simulation.ts';
import type { Command } from './sim/types.ts';
import { isTouchDevice } from './ui/device.ts';
import { FrameStats } from './ui/FrameStats.ts';
import { setUpTuning } from './ui/TuningPanel.ts';
import { createBlock } from './world/block.ts';

const DEFAULT_QUALITY: QualityName = isTouchDevice ? 'mobile' : 'medium';
const WORLD_SEED = 5;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);

/** Settings that survive a reload. Storage can be blocked, so failures are ignored. */
const saved = {
  read(key: string): string | null { try { return localStorage.getItem(`ring-road-${key}`); } catch { return null; } },
  write(key: string, value: string): void { try { localStorage.setItem(`ring-road-${key}`, value); } catch { /* blocked */ } },
};

async function start(): Promise<void> {
  const cover = byId('cover');
  const { renderer, backend } = await createRenderer(params.has('webgl'));
  const canvas = renderer.domElement;
  canvas.id = 'view';
  document.body.prepend(canvas);

  const layout = createBlock(WORLD_SEED);
  const spec = structuredClone(VEHICLES.chituwa);
  const [simulation, assets] = await Promise.all([Simulation.create({ layout, vehicles: [spec] }), loadAssets()]);
  const block = new BlockScene(layout, assets);
  block.bakeReflections(renderer);
  const car = new CarModel(spec);
  const tyres = new TyreEffects();
  const weather = new Weather();
  block.scene.add(car.root, tyres.group, weather.group);

  const view = new ChaseCamera(layout.buildings);
  const pipeline = new Pipeline(renderer, block.scene, view.camera);
  const audio = new GameAudio();
  const loop = new FixedLoop();
  const commands: Command[] = [];

  // --- quality and size -----------------------------------------------------
  let quality: QualityName = DEFAULT_QUALITY;
  let fixedSize: { width: number; height: number } | null = null;

  const resize = () => {
    const width = fixedSize?.width ?? innerWidth;
    const height = fixedSize?.height ?? innerHeight;
    const limit = Math.sqrt((QUALITY[quality].megapixels * 1e6) / (width * height));
    renderer.setPixelRatio(fixedSize ? Math.min(1, limit) : Math.min(devicePixelRatio, limit));
    renderer.setSize(width, height, false);
    view.camera.aspect = width / height;
    view.camera.updateProjectionMatrix();
  };

  const qualityButtons = QUALITY_NAMES.map((name) => {
    const button = document.createElement('button');
    button.textContent = QUALITY[name].label;
    button.addEventListener('click', () => {
      setQuality(name);
      saved.write('quality', name);
    });
    byId('quality').append(button);
    return button;
  });

  const setQuality = (name: QualityName) => {
    quality = name;
    block.applyQuality(QUALITY[name]);
    weather.setCount(QUALITY[name].rainDrops);
    pipeline.build(QUALITY[name]);
    resize();
    qualityButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(QUALITY_NAMES[i] === name)));
  };

  const requested = (params.get('q') ?? saved.read('quality')) as QualityName | null;
  setQuality(requested && Object.hasOwn(QUALITY, requested) ? requested : DEFAULT_QUALITY);
  addEventListener('resize', resize);

  // --- panels and input -----------------------------------------------------
  const menu = byId('menu');
  const tuning = byId('tuning');
  const statsPanel = byId('stats');
  statsPanel.hidden = !params.has('stats');
  const toggleStats = () => {
    statsPanel.hidden = !statsPanel.hidden;
    byId('menu-stats').textContent = statsPanel.hidden ? 'Show stats' : 'Hide stats';
  };
  const showMenu = (open: boolean) => {
    menu.hidden = !open;
    if (open) byId('menu-resume').focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur();
  };
  const showTuning = (open: boolean) => { tuning.hidden = !open; };
  let resetWanted: 'road' | 'start' | null = null;
  let benchmarking = false;
  const reset = () => { resetWanted = 'road'; };

  document.body.classList.toggle('touch', isTouchDevice);
  const controls = new Controls(canvas, isTouchDevice ? new TouchPad(byId('touch')) : null, {
    reset,
    menu: () => { if (!benchmarking) showMenu(menu.hidden === true); },
    tuning: () => { if (!benchmarking) showTuning(tuning.hidden === true); },
    stats: toggleStats,
  });
  setUpTuning(tuning, spec);
  byId('touch-menu').addEventListener('click', () => showMenu(true));
  byId('touch-reset').addEventListener('click', reset);
  byId('menu-resume').addEventListener('click', () => showMenu(false));
  byId('menu-stats').addEventListener('click', toggleStats);
  byId('menu-tuning').addEventListener('click', () => { showMenu(false); showTuning(true); });
  byId('tuning-close').addEventListener('click', () => showTuning(false));

  const volume = byId<HTMLInputElement>('volume');
  audio.volume = Number(saved.read('volume') ?? audio.volume);
  volume.value = String(audio.volume);
  volume.addEventListener('input', () => {
    audio.volume = Number(volume.value);
    saved.write('volume', volume.value);
  });
  for (const event of ['pointerdown', 'pointerup', 'keydown']) addEventListener(event, () => audio.unlock());

  const hudSpeed = byId('hud-speed');
  const hudGear = byId('hud-gear');
  const hudRevs = byId('hud-revs');
  const hudBar = hudRevs.firstElementChild as HTMLElement;

  // --- frame loop -----------------------------------------------------------
  const live = new FrameStats();
  const measured = new FrameStats();
  const timer = new THREE.GPUTimer(renderer);
  let pilot: Autopilot | null = params.has('auto') ? new Autopilot() : null;
  let timing = true;
  let last = performance.now();
  let lastPanel = last;
  let frameCount = 0;
  let lastDraws = { calls: 0, triangles: 0 };

  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const fromRotation = new THREE.Quaternion();
  const toRotation = new THREE.Quaternion();
  const nose = new THREE.Vector3();
  const heading = () => {
    nose.set(0, 0, -1).applyQuaternion(car.root.quaternion);
    return Math.atan2(-nose.x, -nose.z);
  };
  /** Places the car model between the last two simulation ticks. */
  const syncCar = (alpha: number) => {
    const { previous, current } = simulation.state;
    car.root.position.copy(from.fromArray(previous, 0).lerp(to.fromArray(current, 0), alpha));
    car.root.quaternion.copy(fromRotation.fromArray(previous, 3).slerp(toRotation.fromArray(current, 3), alpha));
  };
  syncCar(1);
  view.snap(car.root.position, heading());

  renderer.setAnimationLoop(() => {
    frameCount++;
    const now = performance.now();
    const frameMs = now - last;
    last = now;
    const paused = !menu.hidden;
    const seconds = paused ? 0 : Math.min(frameMs / 1000, 0.25);
    const state = simulation.state.vehicles[0]!;

    const input = controls.read(seconds);
    if (input.throttle > 0 && !paused) byId('hint').classList.add('gone');
    if (!paused) {
      if (resetWanted) commands.push({ type: 'reset', player: 0, toStart: resetWanted === 'start' });
      const alpha = loop.advance(seconds, () => {
        commands.push({ type: 'drive', player: 0, input: pilot ? pilot.drive(simulation.state, 0) : input });
        simulation.step(commands.splice(0));
        for (const event of simulation.state.events) {
          if (event.type !== 'impact') continue;
          audio.impact(event.strength);
          view.bump(event.strength);
          controls.rumble(event.strength);
        }
      });
      syncCar(alpha);
      if (resetWanted && commands.length === 0) {
        resetWanted = null;
        view.snap(car.root.position, heading());
      }
      block.sync(simulation.state, alpha, car.root.position);
      car.update(state);
    }
    view.look(controls.look.yaw, controls.look.pitch);
    controls.look = { yaw: 0, pitch: 0 };
    view.update(car.root.position, heading(), state, controls.lookBack, seconds);
    weather.update(view.velocity);
    tyres.update(state, seconds, view.camera, spec.wheels.width);
    audio.update(state, paused);

    hudSpeed.textContent = String(Math.round(Math.abs(state.forwardSpeed) * 3.6));
    hudGear.textContent = state.gear < 0 ? 'R' : String(state.gear);
    const revs = Math.min(state.rpm / spec.engine.redlineRpm, 1);
    hudBar.style.transform = `scaleX(${revs.toFixed(3)})`;
    hudRevs.classList.toggle('high', revs > 0.9);

    renderer.info.reset();
    if (timing) timer.begin();
    pipeline.render();
    if (timing) {
      timer.end().then((result) => {
        if (result && result.delta > 0) {
          live.addGpu(result.delta);
          measured.addGpu(result.delta);
        }
      }, () => { timing = false; });
    }

    const cpuMs = performance.now() - now;
    live.addFrame(frameMs, cpuMs);
    measured.addFrame(frameMs, cpuMs);
    lastDraws = { calls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };

    if (now - lastPanel > 500) {
      const s = live.summary();
      if (s && !statsPanel.hidden) {
        const size = renderer.getDrawingBufferSize(new THREE.Vector2());
        statsPanel.textContent = [
          `FPS         ${s.fps.toFixed(0)}  (1% low ${s.lowFps.toFixed(0)})`,
          `Frame       ${s.frameMs.toFixed(1)} ms`,
          `CPU / GPU   ${s.cpuMs.toFixed(1)} / ${s.gpuMs?.toFixed(1) ?? 'n/a'} ms`,
          `Draw calls  ${lastDraws.calls}`,
          `Triangles   ${Math.round(lastDraws.triangles).toLocaleString('en')}`,
          `Renderer    ${backend}, ${QUALITY[quality].label}`,
          `Resolution  ${size.x} x ${size.y}`,
        ].join('\n');
      }
      live.clear();
      lastPanel = now;
    }
  });

  // --- benchmark ------------------------------------------------------------
  // Waits for a time and a frame count, so shader compilation can't leak into a measurement.
  const settle = async (seconds: number, frames: number) => {
    const target = frameCount + frames;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    const giveUp = performance.now() + BENCHMARK_GIVE_UP_SECONDS * 1000;
    while (frameCount < target && performance.now() < giveUp) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const results = byId('results');
  const resultsText = byId('results-text');
  const resultsTitle = byId('results-title');
  const copy = byId<HTMLButtonElement>('results-copy');
  const runButton = byId<HTMLButtonElement>('benchmark');

  const benchmark = isTouchDevice ? PHONE_BENCHMARK : DESKTOP_BENCHMARK;

  const runBenchmark = async () => {
    const previous = quality;
    const manual = pilot;
    benchmarking = true;
    runButton.disabled = true;
    showMenu(false);
    document.body.classList.add('benchmarking');
    fixedSize = { width: benchmark.width, height: benchmark.height };
    let hiddenDuringRun = document.hidden;
    const onVisibility = () => { hiddenDuringRun ||= document.hidden; };
    document.addEventListener('visibilitychange', onVisibility);

    const rows = ['Quality     FPS  1%low  CPU ms  GPU ms   Draws  Triangles'];
    results.hidden = false;
    copy.hidden = true;
    byId('results-close').hidden = true;

    for (const [i, step] of benchmark.steps.entries()) {
      const { label } = QUALITY[step];
      resultsTitle.textContent = `Benchmark ${i + 1} of ${benchmark.steps.length}: ${label}`;
      resultsText.textContent = 'The car drives itself. Keep this tab in front.';
      setQuality(step);
      resetWanted = 'start';
      pilot = new Autopilot();
      await settle(BENCHMARK_WARMUP_SECONDS, 60);
      measured.clear();
      await settle(BENCHMARK_MEASURE_SECONDS, 60);
      const s = measured.summary();
      if (!s) {
        rows.push(`${label.padEnd(9)}  no frame finished in time`);
        continue;
      }
      rows.push([
        label.padEnd(9),
        s.fps.toFixed(0).padStart(5),
        s.lowFps.toFixed(0).padStart(6),
        s.cpuMs.toFixed(1).padStart(7),
        (s.gpuMs?.toFixed(1) ?? 'n/a').padStart(7),
        String(lastDraws.calls).padStart(7),
        Math.round(lastDraws.triangles).toLocaleString('en').padStart(10),
      ].join(' '));
    }

    document.removeEventListener('visibilitychange', onVisibility);
    const gpu = (renderer.backend as { device?: { adapterInfo?: { vendor: string; architecture: string } } })
      .device?.adapterInfo;
    rows.push(
      '',
      `Renderer: ${backend}${gpu ? ` (${gpu.vendor} ${gpu.architecture})` : ''}, ${benchmark.width} x ${benchmark.height} (lighter presets render fewer pixels)`,
      `Window: ${innerWidth} x ${innerHeight} at ${devicePixelRatio}x`,
      `Browser: ${navigator.userAgent}`,
    );
    if (hiddenDuringRun) rows.push('Warning: the tab was hidden during the run, so these numbers are not reliable.');

    fixedSize = null;
    pilot = manual;
    benchmarking = false;
    setQuality(previous);
    reset();
    resultsTitle.textContent = 'Benchmark results';
    resultsText.textContent = rows.join('\n');
    document.body.classList.remove('benchmarking');
    copy.hidden = false;
    byId('results-close').hidden = false;
    runButton.disabled = false;
  };

  runButton.addEventListener('click', () => void runBenchmark());
  byId('results-close').addEventListener('click', () => { results.hidden = true; });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(resultsText.textContent ?? '');
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Select the text and copy it';
    }
    setTimeout(() => { copy.textContent = 'Copy results'; }, 1800);
  });

  if (params.has('debug')) Object.assign(window, { game: { simulation, view, car, block, renderer, audio, spec } });
  cover.remove();
}

start().catch((error: unknown) => {
  console.error(error);
  byId('cover').textContent =
    `Ring Road could not start.\nTry the latest Chrome, Edge or Safari with hardware acceleration on.\n\n${String(error)}`;
});
