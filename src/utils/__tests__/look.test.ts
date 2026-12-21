import { describe, expect, it } from 'vitest';
import { TRANSPORT_META } from '../transportMeta';
import { groupStops, stopLabel } from '../groupStops';
import { contrastOnWhite, readableColor } from '../readableColor';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe('readableColor', () => {
  it('keeps colours that already read well and darkens pale ones', () => {
    expect(readableColor('#1E6B45')).toBe('#1e6b45');
    for (const pale of ['#9ACD32', '#FFD400', '#fff', '#FF0']) {
      expect(contrastOnWhite(rgb(readableColor(pale)))).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableColor('teal')).toBe('#14213D');
  });

  it('is not needed for the built-in travel colours', () => {
    for (const { color } of Object.values(TRANSPORT_META)) {
      expect(contrastOnWhite(rgb(color))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('groupStops', () => {
  const at = (number: number, x: number, y = 0) => ({ id: `s${number}`, number, x, y });

  it('shares a pin between stops that would overlap, and only those', () => {
    const groups = groupStops([at(1, 0), at(2, 200), at(3, 210), at(4, 195, 10), at(5, 200, 90)]);
    expect(groups.map((g) => g.label)).toEqual(['1', '2-4', '5']);
    expect(groups[1].stops.map((s) => s.id)).toEqual(['s2', 's3', 's4']);
  });

  it('writes short labels, even for a whole trip in one place', () => {
    expect(stopLabel([7])).toBe('7');
    expect(stopLabel([9, 10])).toBe('9, 10');
    expect(stopLabel([1, 3, 4, 5])).toBe('1, 3-5');
    expect(stopLabel([1, 4, 9, 16, 25, 36])).toBe('6 stops');
    expect(groupStops([])).toEqual([]);
  });
});
