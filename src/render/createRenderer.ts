import * as THREE from 'three/webgpu';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';

export interface RendererInfo {
  renderer: THREE.WebGPURenderer;
  backend: 'WebGPU' | 'WebGL2';
}

export async function createRenderer(forceWebGL: boolean): Promise<RendererInfo> {
  const renderer = new THREE.WebGPURenderer({
    antialias: false, // the post-processing chain does its own anti-aliasing
    powerPreference: 'high-performance',
    forceWebGL,
  });
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.lighting = new ClusteredLighting(512, 32, 24, 48);
  // Counters are reset once per frame in main.ts, so F3 covers every pass.
  renderer.info.autoReset = false;
  await renderer.init();

  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  return { renderer, backend: isWebGPU ? 'WebGPU' : 'WebGL2' };
}
