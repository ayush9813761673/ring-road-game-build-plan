// Downloads source assets and writes the compressed versions the game loads.
// Output is committed, so this only needs running when an asset is added.
// Every entry here must also be listed in CREDITS.md.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PH = 'https://dl.polyhaven.org/file/ph-assets';
const OUT = new URL('../public/assets/', import.meta.url);

const JOBS = [
  { url: `${PH}/HDRIs/hdr/1k/kloppenheim_07_puresky_1k.hdr`, out: 'night_overcast_1k.hdr' },
  { url: `${PH}/Textures/jpg/1k/asphalt_02/asphalt_02_diff_1k.jpg`, out: 'asphalt_diff.webp', quality: 80 },
  { url: `${PH}/Textures/jpg/1k/asphalt_02/asphalt_02_nor_gl_1k.jpg`, out: 'asphalt_nor.webp', quality: 88 },
  { url: `${PH}/Textures/jpg/1k/asphalt_02/asphalt_02_rough_1k.jpg`, out: 'asphalt_rough.webp', quality: 80 },
  ...['concrete_wall_003', 'brick_wall_10', 'concrete_wall_004', 'painted_metal_shutter'].flatMap((name, i) => {
    const out = ['plaster', 'brick', 'concrete', 'shutter'][i];
    return [
      { url: `${PH}/Textures/jpg/1k/${name}/${name}_diff_1k.jpg`, out: `wall_${out}_diff.webp`, quality: 82, size: 512 },
      { url: `${PH}/Textures/jpg/1k/${name}/${name}_nor_gl_1k.jpg`, out: `wall_${out}_nor.webp`, quality: 88, size: 512 },
    ];
  }),
  { url: `${PH}/Textures/jpg/1k/concrete_pavement_02/concrete_pavement_02_diff_1k.jpg`, out: 'paving_diff.webp', quality: 80 },
  { url: `${PH}/Textures/jpg/1k/concrete_pavement_02/concrete_pavement_02_nor_gl_1k.jpg`, out: 'paving_nor.webp', quality: 88 },
];

/** Poly Haven models, reduced to `simplify` (a share of the original triangles) and compressed with Meshopt and WebP. */
const MODELS = [
  { name: 'covered_car', simplify: 0.2, texture: 512 },
  { name: 'concrete_road_barrier', simplify: 0.005, texture: 512 },
  { name: 'utility_box_01', simplify: 0.4, texture: 512 },
  { name: 'trashbag', simplify: 0.1, texture: 256 },
];

await mkdir(OUT, { recursive: true });
for (const job of JOBS) {
  const res = await fetch(job.url);
  if (!res.ok) throw new Error(`${res.status} ${job.url}`);
  let data = Buffer.from(await res.arrayBuffer());
  const before = data.length;
  if (job.quality) {
    const image = sharp(data);
    if (job.size) image.resize(job.size, job.size);
    data = await image.webp({ quality: job.quality }).toBuffer();
  }
  await writeFile(new URL(job.out, OUT), data);
  console.log(`${job.out}: ${(before / 1024).toFixed(0)} kB -> ${(data.length / 1024).toFixed(0)} kB`);
}

const cli = fileURLToPath(new URL('../node_modules/.bin/gltf-transform', import.meta.url));
for (const { name, simplify, texture } of MODELS) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${name}`)).json();
  const { url, include } = files.gltf['1k'].gltf;
  const folder = await mkdtemp(join(tmpdir(), 'ring-road-'));
  for (const [path, source] of [['model.gltf', url], ...Object.entries(include).map(([p, f]) => [p, f.url])]) {
    if (path.includes('..')) throw new Error(`Unexpected path ${path}`);
    const target = join(folder, path);
    await mkdir(dirname(target), { recursive: true });
    const res = await fetch(source);
    if (!res.ok) throw new Error(`${res.status} ${source}`);
    await writeFile(target, Buffer.from(await res.arrayBuffer()));
  }
  const out = fileURLToPath(new URL(`${name}.glb`, OUT));
  execFileSync(cli, [
    'optimize', join(folder, 'model.gltf'), out, '--compress', 'meshopt', '--texture-compress', 'webp',
    '--texture-size', String(texture), '--simplify-ratio', String(simplify), '--simplify-error', '0.03',
  ], { stdio: 'ignore' });
  await rm(folder, { recursive: true });
  console.log(`${name}.glb: ${((await stat(out)).size / 1024).toFixed(0)} kB`);
}
