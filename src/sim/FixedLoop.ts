import { TICK_SECONDS } from './Simulation.ts';

/** Most ticks to run in one frame. Beyond this the game slows down instead of freezing. */
const MAX_TICKS_PER_FRAME = 5;

/** Turns uneven frame times into whole simulation ticks plus a blend factor. */
export class FixedLoop {
  private accumulator = 0;

  /** Runs the due ticks and returns how far (0..1) the frame sits between the last two. */
  advance(frameSeconds: number, tick: () => void): number {
    this.accumulator += frameSeconds;
    let ran = 0;
    while (this.accumulator >= TICK_SECONDS) {
      if (ran === MAX_TICKS_PER_FRAME) {
        this.accumulator %= TICK_SECONDS;
        break;
      }
      tick();
      this.accumulator -= TICK_SECONDS;
      ran++;
    }
    return this.accumulator / TICK_SECONDS;
  }
}
