import * as THREE from 'three/webgpu';
import {
  BENCHMARK_GIVE_UP_SECONDS, BENCHMARK_MEASURE_SECONDS, BENCHMARK_WARMUP_SECONDS, DESKTOP_BENCHMARK, PHONE_BENCHMARK,
} from './data/benchmark.ts';
import { QUALITY, QUALITY_NAMES, type QualityName } from './data/quality.ts';
import { createRenderer } from './render/createRenderer.ts';
import { Pipeline } from './render/Pipeline.ts';
import { StreetCamera } from './render/StreetCamera.ts';
import { StressScene } from './render/StressScene.ts';
import { FixedLoop } from './sim/FixedLoop.ts';
import { Simulation } from './sim/Simulation.ts';
import type { Command } from './sim/types.ts';
import { isTouchDevice } from './ui/device.ts';
import { FrameStats } from './ui/FrameStats.ts';

const CRATES = 64;
const DEFAULT_QUALITY: QualityName = isTouchDevice ? 'mobile' : 'medium';
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);

async function start(): Promise<void> {
  const cover = byId('cover');
  const { renderer, backend } = await createRenderer(params.has('webgl'));
  const canvas = renderer.domElement;
  canvas.id = 'view';
  document.body.prepend(canvas);

  const [simulation, stress] = await Promise.all([
    Simulation.create({ seed: 1, crateCount: CRATES }),
    StressScene.load(CRATES),
  ]);
  const view = new StreetCamera(canvas);
  const pipeline = new Pipeline(renderer, stress.scene, view.camera);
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
    button.addEventListener('click', () => setQuality(name));
    byId('quality').append(button);
    return button;
  });

  const setQuality = (name: QualityName) => {
    quality = name;
    stress.applyQuality(QUALITY[name]);
    pipeline.build(QUALITY[name]);
    resize();
    qualityButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(QUALITY_NAMES[i] === name)));
  };

  const requested = params.get('q') as QualityName | null;
  setQuality(requested && requested in QUALITY ? requested : DEFAULT_QUALITY);
  addEventListener('resize', resize);

  // --- input ----------------------------------------------------------------
  const statsPanel = byId('stats');
  statsPanel.hidden = !params.has('stats');
  const toggleStats = () => { statsPanel.hidden = !statsPanel.hidden; };
  const togglePanel = () => {
    const panel = byId('panel');
    panel.hidden = !panel.hidden;
    byId('touch-menu').setAttribute('aria-expanded', String(!panel.hidden));
  };
  const throwCrates = () => commands.push({ type: 'blast', x: 0, z: 0, strength: 9 });

  document.body.classList.toggle('touch', isTouchDevice);
  if (isTouchDevice) togglePanel(); // start with a clear view on a small screen
  byId('touch-menu').addEventListener('click', togglePanel);
  byId('touch-stats').addEventListener('click', toggleStats);
  byId('touch-throw').addEventListener('click', throwCrates);

  addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.code === 'F3') {
      event.preventDefault();
      toggleStats();
    } else if (event.code === 'KeyH') {
      togglePanel();
    } else if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
      throwCrates();
    }
  });

  // --- frame loop -----------------------------------------------------------
  const live = new FrameStats();
  const measured = new FrameStats();
  const timer = new THREE.GPUTimer(renderer);
  let timing = true;
  let last = performance.now();
  let lastPanel = last;
  let frameCount = 0;
  let lastDraws = { calls: 0, triangles: 0 };

  renderer.setAnimationLoop(() => {
    frameCount++;
    const now = performance.now();
    const frameMs = now - last;
    last = now;
    const seconds = Math.min(frameMs / 1000, 0.25);

    const alpha = loop.advance(seconds, () => simulation.step(commands.splice(0)));
    stress.sync(simulation.state, alpha);
    view.update(seconds);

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
    runButton.disabled = true;
    byId('panel').hidden = true;
    document.body.classList.add('benchmarking');
    fixedSize = { width: benchmark.width, height: benchmark.height };
    let hiddenDuringRun = document.hidden;
    const onVisibility = () => { hiddenDuringRun ||= document.hidden; };
    document.addEventListener('visibilitychange', onVisibility);

    const rows = ['Scene                 FPS  1%low  CPU ms  GPU ms   Draws  Triangles'];
    results.hidden = false;
    copy.hidden = true;
    byId('results-close').hidden = true;

    for (const [i, step] of benchmark.steps.entries()) {
      resultsTitle.textContent = `Benchmark ${i + 1} of ${benchmark.steps.length}: ${step.name}`;
      resultsText.textContent = 'Keep this tab in front.';
      setQuality(step.quality);
      stress.setSeparateMeshes(step.separateMeshes);
      view.restart();
      await settle(BENCHMARK_WARMUP_SECONDS, 60);
      view.restart();
      measured.clear();
      await settle(BENCHMARK_MEASURE_SECONDS, 60);
      const s = measured.summary();
      if (!s) {
        rows.push(`${step.name.padEnd(20)}  no frame finished in time`);
        continue;
      }
      rows.push([
        step.name.padEnd(20),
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
    stress.setSeparateMeshes(0);
    setQuality(previous);
    resultsTitle.textContent = 'Benchmark results';
    resultsText.textContent = rows.join('\n');
    document.body.classList.remove('benchmarking');
    copy.hidden = false;
    byId('results-close').hidden = false;
    byId('panel').hidden = false;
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

  cover.remove();
}

start().catch((error: unknown) => {
  console.error(error);
  byId('cover').textContent =
    `Ring Road could not start.\nTry the latest Chrome, Edge or Safari with hardware acceleration on.\n\n${String(error)}`;
});
