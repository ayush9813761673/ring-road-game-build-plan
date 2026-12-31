import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const WALLS = ['plaster', 'brick', 'concrete', 'shutter'];

export interface Assets {
  sky: THREE.DataTexture;
  asphalt: { diffuse: THREE.Texture; normal: THREE.Texture; rough: THREE.Texture };
  paving: { diffuse: THREE.Texture; normal: THREE.Texture };
  /** One layer per entry in WALLS, so every building shares one material. */
  walls: { diffuse: THREE.DataArrayTexture; normal: THREE.DataArrayTexture };
  models: Record<'covered_car' | 'concrete_road_barrier' | 'utility_box_01' | 'trashbag', Model>;
}

/** A model flattened to one geometry and one material, ready for instancing. */
export interface Model { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }

export async function loadAssets(): Promise<Assets> {
  const loader = new THREE.TextureLoader().setPath('/assets/');
  const tiled = async (name: string, color = false) => {
    const map = await loader.loadAsync(name);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    if (color) map.colorSpace = THREE.SRGBColorSpace;
    return map;
  };
  const gltf = new GLTFLoader().setPath('/assets/').setMeshoptDecoder(MeshoptDecoder);
  const model = async (name: string): Promise<Model> => {
    const { scene } = await gltf.loadAsync(`${name}.glb`);
    scene.updateMatrixWorld(true);
    let mesh: THREE.Mesh | undefined;
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) mesh ??= node;
    });
    if (!mesh) throw new Error(`${name}.glb has no mesh`);
    return { geometry: bake(mesh), material: mesh.material as THREE.MeshStandardMaterial };
  };

  const [sky, aDiffuse, aNormal, aRough, pDiffuse, pNormal, wDiffuse, wNormal, car, barrier, box, bag] = await Promise.all([
    new HDRLoader().loadAsync('/assets/night_overcast_1k.hdr'),
    tiled('asphalt_diff.webp', true), tiled('asphalt_nor.webp'), tiled('asphalt_rough.webp'),
    tiled('paving_diff.webp', true), tiled('paving_nor.webp'),
    layers(WALLS.map((w) => `/assets/wall_${w}_diff.webp`), true), layers(WALLS.map((w) => `/assets/wall_${w}_nor.webp`), false),
    model('covered_car'), model('concrete_road_barrier'), model('utility_box_01'), model('trashbag'),
  ]);
  sky.mapping = THREE.EquirectangularReflectionMapping;
  return {
    sky,
    asphalt: { diffuse: aDiffuse, normal: aNormal, rough: aRough },
    paving: { diffuse: pDiffuse, normal: pNormal },
    walls: { diffuse: wDiffuse, normal: wNormal },
    models: { covered_car: car, concrete_road_barrier: barrier, utility_box_01: box, trashbag: bag },
  };
}

/** Applies a mesh's transform and unpacks its compressed attributes into plain floats. */
function bake(mesh: THREE.Mesh): THREE.BufferGeometry {
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const from = source.getAttribute(name);
    if (!from) continue;
    const values = new Float32Array(from.count * from.itemSize);
    for (let i = 0; i < from.count; i++) {
      for (let c = 0; c < from.itemSize; c++) values[i * from.itemSize + c] = from.getComponent(i, c);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(values, from.itemSize));
  }
  geometry.setIndex(source.index);
  geometry.applyMatrix4(mesh.matrixWorld);
  return geometry;
}

/** Stacks same-sized images into one array texture. */
async function layers(urls: string[], color: boolean): Promise<THREE.DataArrayTexture> {
  const images = await Promise.all(urls.map(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${url}`);
    return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
  }));
  const { width, height } = images[0]!;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(width * height * 4 * images.length);
  images.forEach((image, i) => {
    context.drawImage(image, 0, 0, width, height);
    data.set(context.getImageData(0, 0, width, height).data, i * width * height * 4);
    image.close();
  });
  const texture = new THREE.DataArrayTexture(data, width, height, images.length);
  texture.format = THREE.RGBAFormat;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
