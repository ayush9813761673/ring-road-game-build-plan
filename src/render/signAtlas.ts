import * as THREE from 'three/webgpu';
import type { SignSpec } from '../data/signs.ts';

const COLUMNS = 4;
const CELL_W = 512;
const CELL_H = 128;
const LATIN = '"Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const NATIVE = '"Kohinoor Devanagari", "Noto Sans Devanagari", "Devanagari Sangam MN", "Nirmala UI", FreeSans, sans-serif';

/**
 * Draws every sign into one texture. Row by row, each sign gets a wide board
 * cell (top half of the atlas) and a tall blade cell (bottom half, stored on its side).
 */
export function createSignAtlas(signs: SignSpec[]): THREE.CanvasTexture {
  const rows = Math.ceil(signs.length / COLUMNS);
  const canvas = document.createElement('canvas');
  canvas.width = COLUMNS * CELL_W;
  canvas.height = rows * CELL_H * 2;
  const c = canvas.getContext('2d')!;
  c.textAlign = 'center';
  c.textBaseline = 'middle';

  signs.forEach((sign, i) => {
    const x = (i % COLUMNS) * CELL_W;
    const y = Math.floor(i / COLUMNS) * CELL_H;
    drawBoard(c, sign, x, y);
    drawBlade(c, sign, x, y + rows * CELL_H);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Atlas rectangle for a sign: [u offset, v offset, u size, v size], with v measured from the top. */
export function signCell(signs: SignSpec[], index: number, blade: boolean): [number, number, number, number] {
  const rows = Math.ceil(signs.length / COLUMNS);
  return [
    (index % COLUMNS) / COLUMNS,
    (Math.floor(index / COLUMNS) + (blade ? rows : 0)) / (rows * 2),
    1 / COLUMNS,
    1 / (rows * 2),
  ];
}

const css = (color: number, scale = 1) => {
  const part = (shift: number) => Math.round(Math.min(((color >> shift) & 255) * scale, 255));
  return `rgb(${part(16)} ${part(8)} ${part(0)})`;
};

function paint(c: CanvasRenderingContext2D, sign: SignSpec, x: number, y: number): void {
  c.fillStyle = sign.lit ? css(sign.color) : '#07080b';
  c.fillRect(x, y, CELL_W, CELL_H);
  if (!sign.lit) {
    c.strokeStyle = css(sign.color, 0.8);
    c.lineWidth = 4;
    c.strokeRect(x + 7, y + 7, CELL_W - 14, CELL_H - 14);
  }
}

/** Fits text to a width, then draws it as a tube with a hot core, or as dark cut-out letters. */
function write(c: CanvasRenderingContext2D, sign: SignSpec, text: string, font: string, size: number, x: number, y: number, max: number): void {
  c.font = `700 ${size}px ${font}`;
  const width = c.measureText(text).width;
  if (width > max) c.font = `700 ${Math.floor((size * max) / width)}px ${font}`;
  if (sign.lit) {
    c.fillStyle = '#160d08';
    c.fillText(text, x, y);
    return;
  }
  c.strokeStyle = css(sign.color);
  c.lineWidth = 5;
  c.lineJoin = 'round';
  c.strokeText(text, x, y);
  c.fillStyle = '#fff4ec';
  c.fillText(text, x, y);
}

function drawBoard(c: CanvasRenderingContext2D, sign: SignSpec, x: number, y: number): void {
  paint(c, sign, x, y);
  write(c, sign, sign.title, LATIN, 58, x + CELL_W / 2, y + 47, CELL_W - 48);
  write(c, sign, sign.native, NATIVE, 30, x + CELL_W / 2, y + 98, CELL_W - 80);
}

function drawBlade(c: CanvasRenderingContext2D, sign: SignSpec, x: number, y: number): void {
  paint(c, sign, x, y);
  // One upright letter after another reads down the blade once the cell is turned.
  const letters = [...sign.title.split(' ')[0]!];
  const step = (CELL_W - 40) / letters.length;
  const size = Math.min(step * 1.05, 92);
  letters.forEach((letter, i) => {
    c.save();
    c.translate(x + 20 + step * (i + 0.5), y + CELL_H / 2);
    c.rotate(-Math.PI / 2);
    write(c, sign, letter, LATIN, size, 0, 2, CELL_H - 30);
    c.restore();
  });
}
