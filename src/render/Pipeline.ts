import * as THREE from 'three/webgpu';
import {
  builtinAOContext, builtinIndirectSpecularContext, metalness, mrt, normalView, packNormalToOctahedral, pass,
  renderOutput, roughness, sample, screenUV, step, unpackOctahedralToNormal, vec2, vec3, velocity, velocityViewZ,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { reprojectedBeauty } from 'three/addons/tsl/display/ReprojectedBeautyNode.js';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import type { QualityPreset } from '../data/quality.ts';

/** Surfaces rougher than this skip reflection rays, which saves most of the cost. */
const MAX_REFLECTIVE_ROUGHNESS = 0.45;

interface Disposable {
  dispose(): void;
}

/**
 * Post-processing chain. With reflections, AO or TRAA the order is
 * pre-pass -> AO and reflections -> lit scene -> TRAA -> bloom -> tone mapping.
 * Otherwise the scene renders once, then bloom, tone mapping and FXAA.
 */
export class Pipeline {
  private readonly pipeline: THREE.RenderPipeline;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private owned: Disposable[] = [];

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.scene = scene;
    this.camera = camera;
    this.pipeline = new THREE.RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false; // renderOutput() below does it, so FXAA can run after
  }

  build(preset: QualityPreset): void {
    for (const node of this.owned) node.dispose();
    this.owned = [];

    const beauty = this.own(pass(this.scene, this.camera));
    const beautyColor = beauty.getTextureNode('output');
    let image: THREE.Node = beautyColor;

    if (preset.reflections || preset.ambientOcclusion || preset.antialiasing === 'traa') {
      const pre = this.own(pass(this.scene, this.camera));
      pre.transparent = false;
      pre.setMRT(mrt({
        output: packNormalToOctahedral(normalView),
        surface: vec2(metalness, roughness),
        velocity: vec3(velocity, velocityViewZ),
      }));
      const normals = pre.getTexture('output');
      normals.format = THREE.RGFormat;
      normals.minFilter = normals.magFilter = THREE.NearestFilter; // packed normals cannot be blended
      const surface = pre.getTexture('surface');
      surface.type = THREE.UnsignedByteType;
      surface.format = THREE.RGFormat;
      pre.getTexture('velocity').format = THREE.RGBAFormat;

      const depth = pre.getTextureNode('depth');
      const normalTexture = pre.getTextureNode('output');
      const normal = sample((at) => unpackOctahedralToNormal(normalTexture.sample(at).rg));

      let context: ReturnType<typeof builtinAOContext> | null = null;

      if (preset.ambientOcclusion) {
        const occlusion = this.own(ao(depth, normal, this.camera));
        occlusion.resolutionScale = 0.5;
        occlusion.samples.value = 12;
        occlusion.radius.value = 1.2;
        occlusion.useTemporalFiltering = preset.antialiasing === 'traa';
        context = builtinAOContext(occlusion.getTextureNode().sample(screenUV).r);
      }

      if (preset.reflections) {
        // The node skips pixels whose "metalness" is 0. Passing smoothness instead makes
        // it trace wet asphalt and glass, and skip dry walls.
        const smooth = step(pre.getTextureNode('surface').g, MAX_REFLECTIVE_ROUGHNESS);
        const reflection = this.own(ssr(reprojectedBeauty(beauty, pre), depth, normal, {
          camera: this.camera,
          metalnessNode: smooth,
        }));
        reflection.resolutionScale = preset.reflectionScale;
        reflection.maxDistance.value = 30;
        reflection.thickness.value = 0.6;
        reflection.quality.value = 0.6;
        reflection.blurQuality = 2;
        const blurred = reflection.getBlurredTextureNode(roughness).sample(screenUV);
        context = builtinIndirectSpecularContext(blurred, context as never);
      }

      beauty.contextNode = context;

      if (preset.antialiasing === 'traa') {
        image = this.own(traa(beautyColor, depth, pre.getTextureNode('velocity'), this.camera));
      }
    }

    const glow = this.own(bloom(image as never, 0.35, 0.55, 1));
    const toned = renderOutput((image as typeof beautyColor).add(glow));
    if (preset.antialiasing === 'fxaa') {
      this.pipeline.outputNode = this.own(fxaa(toned));
    } else {
      this.pipeline.outputNode = toned;
    }
    this.pipeline.needsUpdate = true;
  }

  render(): void {
    this.pipeline.render();
  }

  private own<T>(node: T): T {
    this.owned.push(node as Disposable);
    return node;
  }
}
