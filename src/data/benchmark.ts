import type { QualityName } from './quality.ts';

export const BENCHMARK_WARMUP_SECONDS = 3;
export const BENCHMARK_MEASURE_SECONDS = 8;
/** Extra time a step may take to collect enough frames on a slow machine. */
export const BENCHMARK_GIVE_UP_SECONDS = 15;

export interface Benchmark {
  /** Fixed frame size, so results compare between devices. Presets may still render fewer pixels. */
  width: number;
  height: number;
  /** Presets to measure while the car drives itself around the block. */
  steps: QualityName[];
}

export const DESKTOP_BENCHMARK: Benchmark = { width: 1920, height: 1080, steps: ['low', 'medium', 'high'] };

/** Lighter, so a phone doesn't overheat or run out of memory. */
export const PHONE_BENCHMARK: Benchmark = { width: 1280, height: 720, steps: ['mobile', 'low', 'medium'] };
