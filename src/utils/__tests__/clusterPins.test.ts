import { describe, expect, it } from 'vitest';
import { clusterPins } from '../clusterPins';

describe('clusterPins', () => {
  it('groups photos that would overlap and keeps distant ones apart', () => {
    const groups = clusterPins([
      { id: 'a', x: 5, y: 5 },
      { id: 'b', x: 20, y: 12 },
      { id: 'c', x: 400, y: 300 },
    ]);
    expect(groups.map((g) => g.ids)).toEqual([['a', 'b'], ['c']]);
  });

  it('keeps thousands of photos down to a drawable number of pins', () => {
    const pins = Array.from({ length: 5000 }, (_, i) => ({
      id: String(i),
      x: (i * 37) % 800,
      y: (i * 91) % 420,
    }));
    const groups = clusterPins(pins);
    expect(groups.length).toBeLessThanOrEqual(120);
    expect(groups.reduce((n, g) => n + g.ids.length, 0)).toBe(5000);
  });
});
