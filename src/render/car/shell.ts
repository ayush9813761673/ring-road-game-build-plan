import * as THREE from 'three/webgpu';

/** Smooth curve through [position, value] points, with no overshoot between them. */
export function curve(points: [number, number][]): (at: number) => number {
  const slopes = points.map((_, i) => {
    if (i === 0 || i === points.length - 1) return 0;
    const [x0, y0] = points[i - 1]!;
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[i + 1]!;
    const a = (y1 - y0) / (x1 - x0);
    const b = (y2 - y1) / (x2 - x1);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (at) => {
    if (at <= points[0]![0]) return points[0]![1];
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i]!;
      if (at > x1) continue;
      const [x0, y0] = points[i - 1]!;
      const h = x1 - x0;
      const t = (at - x0) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * slopes[i - 1]!
        + (3 * t2 - 2 * t3) * y1 + (t3 - t2) * h * slopes[i]!;
    }
    return points[points.length - 1]![1];
  };
}

/** One cross-section, right side only, from the lower edge up to the centre line. */
export type Section = [x: number, y: number][];

/**
 * Skins cross-sections placed along z into one smooth shell, mirrored left to right.
 * `pick` chooses a material slot for each patch from its row and position along z.
 */
export function skin(
  stations: number[], section: (z: number) => Section, pick: (row: number, z: number) => number, cap = true,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const rows = section(stations[0]!).length;
  const columns = rows * 2 - 1;
  for (const z of stations) {
    const points = section(z);
    for (const [x, y] of points) positions.push(x, y, z);
    for (let r = rows - 2; r >= 0; r--) positions.push(-points[r]![0], points[r]![1], z);
  }

  const groups: number[][] = [];
  const add = (slot: number, ...indices: number[]) => (groups[slot] ??= []).push(...indices);
  for (let s = 0; s < stations.length - 1; s++) {
    const middle = (stations[s]! + stations[s + 1]!) / 2;
    for (let c = 0; c < columns - 1; c++) {
      const row = c < rows - 1 ? c : columns - 2 - c;
      const a = s * columns + c;
      const b = a + 1;
      const d = a + columns;
      add(pick(row, middle), a, b, d, b, d + 1, d);
    }
  }
  if (cap) {
    // Flat ends get their own vertices, so the edge stays crisp.
    for (const [s, flip] of [[0, false], [stations.length - 1, true]] as const) {
      const base = positions.length / 3;
      let cy = 0;
      for (let c = 0; c < columns; c++) {
        const o = (s * columns + c) * 3;
        positions.push(positions[o]!, positions[o + 1]!, positions[o + 2]!);
        cy += positions[o + 1]! / columns;
      }
      positions.push(0, cy, stations[s]!);
      for (let c = 0; c < columns; c++) {
        const next = (c + 1) % columns;
        const triangle = [base + columns, base + next, base + c];
        if (flip) triangle.reverse();
        add(pick(-1, stations[s]!), ...triangle);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const index: number[] = [];
  groups.forEach((indices, slot) => {
    if (!indices) return;
    geometry.addGroup(index.length, indices.length, slot);
    index.push(...indices);
  });
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Evenly spaced values, plus any exact positions that must be hit. */
export function stationsBetween(from: number, to: number, step: number, exact: number[] = []): number[] {
  const values = new Set(exact.filter((v) => v > from && v < to));
  const count = Math.ceil((to - from) / step);
  for (let i = 0; i <= count; i++) {
    const v = from + ((to - from) * i) / count;
    if (![...values].some((e) => Math.abs(e - v) < step * 0.35) || i === 0 || i === count) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}
