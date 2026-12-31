/** Chase camera feel. Metres, seconds and degrees. */
export const CAMERA = {
  distance: 5.3,
  height: 1.85,
  /** How far ahead of the car, and how high, the camera looks. */
  lookAhead: 1.6,
  lookHeight: 0.95,
  /** Higher follows turns faster. */
  turnFollow: 4.2,
  /** 0 stays behind the bonnet, 1 stays behind the direction of travel. */
  followTravel: 0.62,
  fov: 58,
  fovFast: 80,
  /** Speed in m/s where the widest view is reached. */
  fovSpeed: 38,
  shake: 1,
};
