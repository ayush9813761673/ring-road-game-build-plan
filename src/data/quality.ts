export type QualityName = 'mobile' | 'low' | 'medium' | 'high';

export interface QualityPreset {
  label: string;
  /** Most pixels to shade, in millions. 1080p is 2.07. Larger windows render below native size. */
  megapixels: number;
  /** Point lights that stay on. */
  lights: number;
  /** Screen-space reflections. */
  reflections: boolean;
  /** Reflection buffer size relative to the frame. */
  reflectionScale: number;
  ambientOcclusion: boolean;
  antialiasing: 'fxaa' | 'traa';
  shadowMapSize: number;
  rainDrops: number;
}

export const QUALITY: Record<QualityName, QualityPreset> = {
  mobile: {
    label: 'Phone',
    megapixels: 0.6,
    lights: 32,
    reflections: false,
    reflectionScale: 0.5,
    ambientOcclusion: false,
    antialiasing: 'fxaa',
    shadowMapSize: 1024,
    rainDrops: 1500,
  },
  low: {
    label: 'Low',
    megapixels: 1.0,
    lights: 64,
    reflections: false,
    reflectionScale: 0.5,
    ambientOcclusion: false,
    antialiasing: 'fxaa',
    shadowMapSize: 1024,
    rainDrops: 3000,
  },
  medium: {
    label: 'Medium',
    megapixels: 2.07,
    lights: 160,
    reflections: true,
    reflectionScale: 0.5,
    ambientOcclusion: false,
    antialiasing: 'traa',
    shadowMapSize: 2048,
    rainDrops: 8000,
  },
  high: {
    label: 'High',
    megapixels: 2.07,
    lights: 320,
    reflections: true,
    reflectionScale: 1,
    ambientOcclusion: true,
    antialiasing: 'traa',
    shadowMapSize: 2048,
    rainDrops: 14000,
  },
};

export const QUALITY_NAMES = Object.keys(QUALITY) as QualityName[];
