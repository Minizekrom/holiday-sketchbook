/** Contrast needed for normal-size text. */
const MIN_CONTRAST = 4.5;

function channels(hex: string): number[] | null {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

export function contrastOnWhite(rgb: number[]): number {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** A line's own colour, darkened just enough to read as text on white. */
export function readableColor(hex: string): string {
  let rgb = channels(hex);
  if (!rgb) return '#14213D';
  while (contrastOnWhite(rgb) < MIN_CONTRAST) rgb = rgb.map((c) => Math.floor(c * 0.92));
  return `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** A line's own colour for drawing its track, unless it would vanish on white. */
export function trackColor(hex: string): string {
  const rgb = channels(hex);
  return rgb && contrastOnWhite(rgb) >= 1.5 ? hex : readableColor(hex);
}
