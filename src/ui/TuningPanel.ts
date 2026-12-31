import { TUNING } from '../data/tuning.ts';
import type { VehicleSpec } from '../data/vehicles.ts';

/** Live sliders for the car. "Copy tuning" gives numbers that can be pasted back into the data file. */
export function setUpTuning(root: HTMLElement, spec: VehicleSpec): void {
  const defaults = structuredClone(spec);
  const list = root.querySelector<HTMLElement>('#tuning-list')!;
  const refresh = TUNING.map((slider) => {
    const row = document.createElement('label');
    const name = document.createElement('span');
    const value = document.createElement('output');
    const range = document.createElement('input');
    name.textContent = slider.label;
    row.title = slider.hint;
    range.type = 'range';
    Object.assign(range, { min: String(slider.min), max: String(slider.max), step: String(slider.step) });
    const show = () => {
      const current = slider.read(spec);
      range.value = String(current);
      value.textContent = String(+current.toFixed(2));
      row.classList.toggle('changed', current !== slider.read(defaults));
    };
    range.addEventListener('input', () => { slider.write(spec, Number(range.value)); show(); });
    range.addEventListener('change', () => range.blur()); // give the arrow keys back to the car
    row.append(name, value, range);
    list.append(row);
    show();
    return show;
  });

  root.querySelector('#tuning-reset')!.addEventListener('click', () => {
    TUNING.forEach((slider) => slider.write(spec, slider.read(defaults)));
    refresh.forEach((show) => show());
  });
  const copy = root.querySelector<HTMLButtonElement>('#tuning-copy')!;
  copy.addEventListener('click', async () => {
    const lines = TUNING.map((slider) => {
      const now = slider.read(spec);
      const before = slider.read(defaults);
      return `${slider.label}: ${+now.toFixed(3)}${now === before ? '' : ` (was ${before})`}`;
    });
    try {
      await navigator.clipboard.writeText(`${spec.name} tuning\n${lines.join('\n')}`);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Copying is blocked';
    }
    setTimeout(() => { copy.textContent = 'Copy tuning'; }, 1800);
    copy.blur();
  });
}
