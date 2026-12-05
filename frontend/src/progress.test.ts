import { expect, it } from 'vitest';
import { compareSet, progressOf } from './progress';

let seq = 1;
const set = (weight: string, reps: number, warmup = false) => ({ id: seq++, weight, reps, warmup, note: null });

it('more Weight or more Reps is up; less is down; the same is neither', () => {
  expect(compareSet(set('140', 5), set('135', 5))).toBe('up');
  expect(compareSet(set('135', 6), set('135', 5))).toBe('up');
  expect(compareSet(set('130', 5), set('135', 5))).toBe('down');
  expect(compareSet(set('135', 4), set('135', 5))).toBe('down');
  expect(compareSet(set('135', 5), set('135', 5))).toBeNull();
});

it('Weight is compared as a number, fractions included', () => {
  expect(compareSet(set('135.0', 5), set('135', 5))).toBeNull();
  expect(compareSet(set('137.5', 5), set('135', 5))).toBe('up');
  expect(compareSet(set('2.5', 5), set('10', 5))).toBe('down');
});

it('when Weight and Reps disagree, Weight decides', () => {
  expect(compareSet(set('140', 3), set('135', 5))).toBe('up');
  expect(compareSet(set('130', 8), set('135', 5))).toBe('down');
});

it('the Nth Set of each mark is compared with Last-time’s Nth of that mark, across its Lines', () => {
  const last = {
    date: '2026-12-01',
    lines: [{ sets: [set('45', 10, true), set('135', 5), set('135', 5)] }, { sets: [set('115', 10)] }],
  };
  const today = [set('45', 10, true), set('45', 12, true), set('140', 5), set('135', 4), set('115', 10), set('100', 10)];
  expect(progressOf(today, last)).toEqual([null, null, 'up', 'down', null, null]);
});

it('with no Last-time nothing is marked', () => {
  expect(progressOf([set('135', 5)], null)).toEqual([null]);
  expect(progressOf([set('135', 5)], undefined)).toEqual([null]);
});
