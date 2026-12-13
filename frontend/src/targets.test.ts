import { describe, expect, it } from 'vitest';
import { formatTarget, stepOf, targetOf, totalSets, type Target } from './targets';

const LIGHT = { sets: 2, reps_min: 12, reps_max: 12, weight: '30' };
const HEAVY = { sets: 1, reps_min: 6, reps_max: 8, weight: '50' };
const STEPPED: Target = { steps: [LIGHT, HEAVY] };

describe('formatTarget', () => {
  it('reads one step as before, and steps joined by commas', () => {
    expect(formatTarget({ steps: [{ sets: 3, reps_min: 8, reps_max: 10, weight: '135' }] })).toBe('3 × 8–10 @ 135');
    expect(formatTarget({ steps: [{ sets: null, reps_min: 8, reps_max: 8, weight: null }] })).toBe('8');
    expect(formatTarget(STEPPED)).toBe('2 × 12 @ 30, 1 × 6–8 @ 50');
  });
});

describe('totalSets', () => {
  it('adds up the steps, or is null when the last has no count', () => {
    expect(totalSets(STEPPED)).toBe(3);
    expect(totalSets({ steps: [LIGHT, { ...HEAVY, sets: null }] })).toBeNull();
  });
});

describe('stepOf', () => {
  it('counts Working Sets through the steps; past the plan is the last step', () => {
    expect([0, 1, 2, 3, 4].map((w) => stepOf(STEPPED, w))).toEqual([
      { index: 0, first: true },
      { index: 0, first: false },
      { index: 1, first: true },
      { index: 1, first: false },
      { index: 1, first: false },
    ]);
  });

  it('a one-step Target is always its only step', () => {
    expect(stepOf({ steps: [HEAVY] }, 0)).toEqual({ index: 0, first: true });
    expect(stepOf({ steps: [HEAVY] }, 5)).toEqual({ index: 0, first: false });
  });
});

describe('targetOf', () => {
  it('takes a Target in steps, none for null, and refuses another shape', () => {
    expect(targetOf(STEPPED)).toEqual(STEPPED);
    expect(targetOf(null)).toBeNull();
    expect(targetOf({ steps: [] })).toBe(false);
    expect(targetOf(LIGHT)).toBe(false);
  });
});
