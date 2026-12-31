export interface FrameSummary {
  fps: number;
  /** Frame rate of the slowest 1% of frames, which is what stutter feels like. */
  lowFps: number;
  frameMs: number;
  cpuMs: number;
  /** Null when the browser does not expose GPU timing. */
  gpuMs: number | null;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Collects per-frame timings until they are read and cleared. */
export class FrameStats {
  private frames: number[] = [];
  private cpu: number[] = [];
  private gpu: number[] = [];

  addFrame(frameMs: number, cpuMs: number): void {
    this.frames.push(frameMs);
    this.cpu.push(cpuMs);
  }

  addGpu(ms: number): void {
    this.gpu.push(ms);
  }

  clear(): void {
    this.frames = [];
    this.cpu = [];
    this.gpu = [];
  }

  summary(): FrameSummary | null {
    if (this.frames.length === 0) return null;
    const slowest = [...this.frames].sort((a, b) => b - a);
    const worst = slowest.slice(0, Math.max(1, Math.round(slowest.length / 100)));
    const frameMs = mean(this.frames);
    return {
      fps: 1000 / frameMs,
      lowFps: 1000 / mean(worst),
      frameMs,
      cpuMs: mean(this.cpu),
      gpuMs: this.gpu.length > 0 ? mean(this.gpu) : null,
    };
  }
}
