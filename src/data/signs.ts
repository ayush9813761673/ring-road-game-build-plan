/** Shop and brand names on the block. All fictional. `native` is the second line in Devanagari. */
export interface SignSpec {
  title: string;
  native: string;
  /** Tube colour, and whether letters glow on a dark board or are cut out of a lit one. */
  color: number;
  lit: boolean;
}

export const SIGNS: SignSpec[] = [
  { title: 'LALI MOMO', native: 'लाली मःमः', color: 0xff3b30, lit: false },
  { title: 'KALO BIRALO', native: 'कालो बिरालो', color: 0xff2f92, lit: false },
  { title: 'JUNELI HOTEL', native: 'जुनेली होटल', color: 0x2fd6ff, lit: false },
  { title: 'TARA CYBER', native: 'तारा साइबर', color: 0x38ffb4, lit: false },
  { title: 'NAULO CINEMA', native: 'नौलो सिनेमा', color: 0xffb02e, lit: false },
  { title: 'BIJULI ARCADE', native: 'बिजुली', color: 0x9a5cff, lit: false },
  { title: 'KUHIRA RADIO', native: 'कुहिरा रेडियो', color: 0xffd9a0, lit: true },
  { title: 'AUSADHI', native: 'औषधि पसल', color: 0x2ee06a, lit: true },
  { title: 'YANTRA MOTORS', native: 'यन्त्र मोटर्स', color: 0xff6a2b, lit: true },
  { title: 'SAJHA CHIYA', native: 'साझा चिया', color: 0xffc34d, lit: true },
  { title: 'PAHAD TAILORS', native: 'पहाड टेलर्स', color: 0x7fb4ff, lit: true },
  { title: 'RATO GHAR', native: 'रातो घर', color: 0xff4a4a, lit: false },
];
