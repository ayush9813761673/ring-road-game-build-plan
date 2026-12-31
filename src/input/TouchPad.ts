import type { DriveInput } from '../sim/types.ts';

/** Thumb travel in pixels for full lock. */
const STEER_TRAVEL = 62;

/** On-screen steering and pedals. Several fingers can be down at once. */
export class TouchPad {
  readonly state: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, horn: false };

  constructor(root: HTMLElement) {
    const steer = root.querySelector<HTMLElement>('#steer')!;
    const knob = root.querySelector<HTMLElement>('#steer-knob')!;
    let finger = -1;
    let origin = 0;
    const move = (x: number) => {
      const raw = Math.max(-1, Math.min(1, (x - origin) / STEER_TRAVEL));
      this.state.steer = Math.sign(raw) * Math.abs(raw) ** 1.25;
      knob.style.transform = `translateX(${raw * STEER_TRAVEL}px)`;
    };
    steer.addEventListener('pointerdown', (event) => {
      if (finger >= 0) return;
      finger = event.pointerId;
      // Steering starts from wherever the thumb lands, so there is nothing to aim for.
      origin = event.clientX;
      steer.setPointerCapture(event.pointerId);
      steer.classList.add('held');
      move(event.clientX);
    });
    steer.addEventListener('pointermove', (event) => { if (event.pointerId === finger) move(event.clientX); });
    const release = (event: PointerEvent) => {
      if (event.pointerId !== finger) return;
      finger = -1;
      steer.classList.remove('held');
      this.state.steer = 0;
      knob.style.transform = '';
    };
    steer.addEventListener('pointerup', release);
    steer.addEventListener('pointercancel', release);

    const hold = (id: string, set: (down: boolean) => void) => {
      const button = root.querySelector<HTMLElement>(id)!;
      const change = (down: boolean) => { button.classList.toggle('held', down); set(down); };
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        change(true);
      });
      button.addEventListener('pointerup', () => change(false));
      button.addEventListener('pointercancel', () => change(false));
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    };
    hold('#pedal-gas', (down) => { this.state.throttle = down ? 1 : 0; });
    hold('#pedal-brake', (down) => { this.state.brake = down ? 1 : 0; });
    hold('#pedal-hand', (down) => { this.state.handbrake = down; });
    hold('#touch-horn', (down) => { this.state.horn = down; });
  }
}
