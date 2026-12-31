import type { DriveInput } from '../sim/types.ts';
import type { TouchPad } from './TouchPad.ts';

const DEAD_ZONE = 0.12;
const LOOK_SPEED = 0.0042;
const STICK_LOOK = 2.6;
const SCROLL_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export interface Actions { reset: () => void; menu: () => void; tuning: () => void; stats: () => void }

const curve = (v: number) => {
  const size = Math.max(Math.abs(v) - DEAD_ZONE, 0) / (1 - DEAD_ZONE);
  return Math.sign(v) * size ** 1.4; // finer control near the centre
};

/** Merges keyboard, mouse, gamepad and touch into one set of driving inputs. */
export class Controls {
  /** Camera movement since the last read, in radians. */
  look = { yaw: 0, pitch: 0 };
  lookBack = false;
  private readonly keys = new Set<string>();
  private readonly touch: TouchPad | null;
  private readonly actions: Actions;
  private padButtons: boolean[] = [];

  constructor(view: HTMLElement, touch: TouchPad | null, actions: Actions) {
    this.touch = touch;
    this.actions = actions;
    addEventListener('keydown', (event) => this.onKey(event));
    addEventListener('keyup', (event) => this.keys.delete(event.code));
    addEventListener('blur', () => this.keys.clear());

    let dragging = -1;
    let x = 0;
    let y = 0;
    view.addEventListener('pointerdown', (event) => {
      if (dragging >= 0) return;
      dragging = event.pointerId;
      ({ clientX: x, clientY: y } = event);
      view.setPointerCapture(event.pointerId);
    });
    view.addEventListener('pointermove', (event) => {
      if (event.pointerId !== dragging) return;
      this.look.yaw -= (event.clientX - x) * LOOK_SPEED;
      this.look.pitch += (event.clientY - y) * LOOK_SPEED * 0.7;
      ({ clientX: x, clientY: y } = event);
    });
    const stop = (event: PointerEvent) => { if (event.pointerId === dragging) dragging = -1; };
    view.addEventListener('pointerup', stop);
    view.addEventListener('pointercancel', stop);
  }

  read(seconds: number): DriveInput {
    const key = (...codes: string[]) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
    const input: DriveInput = {
      throttle: key('KeyW', 'ArrowUp'),
      brake: key('KeyS', 'ArrowDown'),
      steer: key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft'),
      handbrake: key('Space') === 1,
      horn: key('KeyH') === 1,
    };
    this.lookBack = key('KeyC') === 1;

    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (pad) {
      const down = (i: number) => pad.buttons[i]?.pressed ?? false;
      const pressed = (i: number) => down(i) && !this.padButtons[i];
      const stick = curve(pad.axes[0] ?? 0);
      if (stick !== 0) input.steer = stick;
      input.throttle = Math.max(input.throttle, pad.buttons[7]?.value ?? 0);
      input.brake = Math.max(input.brake, pad.buttons[6]?.value ?? 0);
      input.handbrake ||= down(0) || down(5);
      input.horn ||= down(10);
      this.lookBack ||= down(11);
      this.look.yaw -= curve(pad.axes[2] ?? 0) * STICK_LOOK * seconds;
      this.look.pitch += curve(pad.axes[3] ?? 0) * STICK_LOOK * 0.6 * seconds;
      if (pressed(3)) this.actions.reset();
      if (pressed(9)) this.actions.menu();
      this.padButtons = pad.buttons.map((b) => b.pressed);
    }

    if (this.touch) {
      const t = this.touch.state;
      if (t.steer !== 0) input.steer = t.steer;
      input.throttle = Math.max(input.throttle, t.throttle);
      input.brake = Math.max(input.brake, t.brake);
      input.handbrake ||= t.handbrake;
      input.horn ||= t.horn;
    }
    return input;
  }

  /** Shakes the gamepad, or a phone that supports it. */
  rumble(strength: number): void {
    const power = Math.min(strength / 9, 1);
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    void pad?.vibrationActuator?.playEffect('dual-rumble', {
      duration: 90 + power * 160, strongMagnitude: power, weakMagnitude: power * 0.6,
    }).catch(() => {});
    if (this.touch && power > 0.2) navigator.vibrate?.(20 + power * 60);
  }

  private onKey(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code === 'F3') event.preventDefault();
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLButtonElement) {
      // Leave keys to a focused control, except the ones that close panels.
      if (event.code !== 'Escape' && event.code !== 'F3' && event.code !== 'KeyT') return;
    } else if (SCROLL_KEYS.has(event.code)) {
      event.preventDefault();
    }
    this.keys.add(event.code);
    if (event.repeat) return;
    if (event.code === 'KeyR') this.actions.reset();
    else if (event.code === 'Escape') this.actions.menu();
    else if (event.code === 'KeyT') this.actions.tuning();
    else if (event.code === 'F3') this.actions.stats();
  }
}
