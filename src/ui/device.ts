/** True when touch is the main input. Laptops with a touchscreen still count as desktop. */
export const isTouchDevice = matchMedia('(hover: none) and (pointer: coarse)').matches;
