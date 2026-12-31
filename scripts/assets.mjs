// Downloads source assets and writes the compressed versions the game loads.
// Output is committed, so this only needs running when an asset is added.
// Every entry here must also be listed in CREDITS.md.
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const PH = 'https://dl.polyhaven.org/file/ph-assets';
const OUT = new URL('../public/assets/', import.meta.url);

const JOBS = [
  { url: `${PH}/HDRIs/hdr/1k/kloppenheim_07_puresky_1k.hdr`, out: 'night_overcast_1k.hdr' },
  { url: `${PH}/Textures/jpg/1k/asphalt_02/asphalt_02_diff_1k.jpg`, out: 'asphalt_diff.webp', quality: 80 },
  { url: `${PH}/Textures/jpg/1k/asphalt_02/asphalt_02_nor_gl_1k.jpg`, out: 'asphalt_nor.webp', quality: 88 },
  { url: `${PH}/Textures/jpg/1k/asphalt_02/asphalt_02_rough_1k.jpg`, out: 'asphalt_rough.webp', quality: 80 },
];

await mkdir(OUT, { recursive: true });
for (const job of JOBS) {
  const res = await fetch(job.url);
  if (!res.ok) throw new Error(`${res.status} ${job.url}`);
  let data = Buffer.from(await res.arrayBuffer());
  const before = data.length;
  if (job.quality) data = await sharp(data).webp({ quality: job.quality }).toBuffer();
  await writeFile(new URL(job.out, OUT), data);
  console.log(`${job.out}: ${(before / 1024).toFixed(0)} kB -> ${(data.length / 1024).toFixed(0)} kB`);
}
