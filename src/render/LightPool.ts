import * as THREE from 'three/webgpu';

export interface Emitter { position: THREE.Vector3; color: THREE.Color; intensity: number; range: number }

/**
 * A fixed set of point lights shared by every lamp and sign on the map. The nearest
 * emitters get one each frame. The number of lights never changes, so no shader
 * has to be rebuilt while driving.
 */
export class LightPool {
  readonly group = new THREE.Group();
  private readonly emitters: Emitter[];
  private readonly lights: THREE.PointLight[] = [];
  private readonly order: { emitter: Emitter; distance: number }[];

  constructor(emitters: Emitter[]) {
    this.emitters = emitters;
    this.order = emitters.map((emitter) => ({ emitter, distance: 0 }));
  }

  resize(count: number): void {
    const wanted = Math.min(count, this.emitters.length);
    while (this.lights.length > wanted) this.group.remove(this.lights.pop()!);
    while (this.lights.length < wanted) {
      const light = new THREE.PointLight();
      this.lights.push(light);
      this.group.add(light);
    }
  }

  update(focus: THREE.Vector3): void {
    for (const entry of this.order) {
      // A long-range lamp matters from further away than a small sign.
      entry.distance = entry.emitter.position.distanceTo(focus) - entry.emitter.range * 0.5;
    }
    this.order.sort((a, b) => a.distance - b.distance);
    // Lights fade out before they are handed to a nearer emitter, so none of them pop.
    const cutoff = this.order[this.lights.length]?.distance ?? Infinity;
    this.lights.forEach((light, i) => {
      const { emitter, distance } = this.order[i]!;
      const fade = cutoff === Infinity ? 1 : THREE.MathUtils.clamp((cutoff - distance) / 12, 0, 1);
      light.position.copy(emitter.position);
      light.color.copy(emitter.color);
      light.intensity = emitter.intensity * fade;
      light.distance = emitter.range;
    });
  }
}
