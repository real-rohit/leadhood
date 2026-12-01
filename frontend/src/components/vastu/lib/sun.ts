// Where the sun is (Leadhood only): azimuth / altitude for a place, day of the year and local solar hour, so the 3D
// house gets real morning / evening light and night. Standard declination + hour-angle formulas (±1°).

export interface SunPos {
  /** Compass bearing of the sun, degrees clockwise from north. */
  azimuth: number;
  /** Height above the horizon, degrees (negative = night). */
  altitude: number;
}

/** Day of the year (1–366) for a date. */
export const dayOfYear = (d: Date) => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);

/**
 * Sun position at latitude `lat` (degrees) on day `day` (1–366) at local solar time `hour` (0–24, 12 = noon).
 */
export function sunPosition(lat: number, day: number, hour: number): SunPos {
  const R = Math.PI / 180;
  const decl = 23.44 * Math.sin(R * (360 / 365) * (day + 284));
  const H = 15 * (hour - 12), phi = lat * R, d = decl * R, h = H * R;
  const sinAlt = Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(h);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  // Azimuth from north, clockwise.
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(phi) - Math.tan(d) * Math.cos(phi)) / R + 180;
  return { azimuth: ((az % 360) + 360) % 360, altitude: alt / R };
}

/** 0 at night … 1 in full day, a soft ramp around sunrise / sunset. */
export const daylight = (altitude: number) => Math.max(0, Math.min(1, (altitude + 4) / 14));
