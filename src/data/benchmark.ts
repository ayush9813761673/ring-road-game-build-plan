import type { QualityName } from './quality.ts';

export interface BenchmarkStep {
  name: string;
  quality: QualityName;
  /** Extra meshes drawn one by one, which is WebGPURenderer's known weak spot. */
  separateMeshes: number;
}

export const BENCHMARK_WARMUP_SECONDS = 3;
export const BENCHMARK_MEASURE_SECONDS = 5;
/** Extra time a step may take to collect enough frames on a slow machine. */
export const BENCHMARK_GIVE_UP_SECONDS = 15;

export const BENCHMARK_STEPS: BenchmarkStep[] = [
  { name: 'Low', quality: 'low', separateMeshes: 0 },
  { name: 'Medium', quality: 'medium', separateMeshes: 0 },
  { name: 'High', quality: 'high', separateMeshes: 0 },
  { name: 'High + 1000 meshes', quality: 'high', separateMeshes: 1000 },
  { name: 'High + 3000 meshes', quality: 'high', separateMeshes: 3000 },
];
