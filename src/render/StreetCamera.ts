import * as THREE from 'three/webgpu';

const START_Z = 70;
const END_Z = -170;
const SPEED = 12;

/** Rolls down the street on a fixed path so runs are comparable. Dragging looks around. */
export class StreetCamera {
  readonly camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 700);
  private distance = 0;
  private yaw = 0;
  private pitch = 0;

  constructor(canvas: HTMLCanvasElement) {
    // Follows one pointer by position. movementX is unreliable for touch in some browsers.
    let drag: { id: number; x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (drag) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (drag?.id !== e.pointerId) return;
      this.yaw += (e.clientX - drag.x) * 0.003;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - drag.y) * 0.003, -0.6, 0.9);
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const release = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    this.camera.rotation.order = 'YXZ';
  }

  restart(): void {
    this.distance = 0;
    this.yaw = this.pitch = 0;
  }

  update(seconds: number): void {
    this.distance = (this.distance + seconds * SPEED) % (START_Z - END_Z);
    this.camera.position.set(4.5, 1.9, START_Z - this.distance);
    this.camera.rotation.set(0.02 + this.pitch, 0.06 + this.yaw, 0);
  }
}
