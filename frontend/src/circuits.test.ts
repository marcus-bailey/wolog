import { describe, expect, it } from 'vitest';
import { circuitKeys, circuitOf, circuitPlaces, keepCircuits, moveLine, nextInRound, roundOf } from './circuits';

// Squat, then a Circuit of Pushdown, Curl and Lateral raise, then Dip.
const DAY = [false, false, true, true, false];

describe('circuitKeys and circuitPlaces', () => {
  it('name each Circuit by its first Line', () => {
    expect(circuitKeys(DAY)).toEqual([null, 1, 1, 1, null]);
    expect(circuitPlaces(DAY)).toEqual([null, 'start', 'middle', 'end', null]);
    expect(circuitOf(DAY, 2)).toEqual([1, 2, 3]);
    expect(circuitOf(DAY, 0)).toEqual([]);
  });
});

describe('moveLine', () => {
  it('a Line moved inside a Circuit joins it', () => {
    // Dip up past Lateral raise: it lands between Curl and Lateral raise.
    expect(moveLine(DAY, 4, -1)).toEqual({ order: [0, 1, 2, 4, 3], joined: [false, false, true, true, true] });
  });

  it('the end Line moved out of its Circuit leaves it', () => {
    // Lateral raise down past Dip.
    expect(moveLine(DAY, 3, 1)).toEqual({ order: [0, 1, 2, 4, 3], joined: [false, false, true, false, false] });
  });

  it('swapping inside a Circuit keeps it whole', () => {
    expect(moveLine(DAY, 2, -1).joined).toEqual([false, false, true, true, false]);
  });

  it('a Circuit left with one Line is gone', () => {
    const two = [false, true, false];
    expect(moveLine(two, 1, 1)).toEqual({ order: [0, 2, 1], joined: [false, false, false] });
  });

  it('a Line of one Circuit moved into another joins the other', () => {
    // [A, B] then [C, D]: C up between A and B.
    expect(moveLine([false, true, false, true], 2, -1)).toEqual({
      order: [0, 2, 1, 3],
      joined: [false, true, true, false],
    });
  });
});

describe('keepCircuits', () => {
  it('closes the gap of a removed Line', () => {
    expect(keepCircuits(DAY, [0, 1, 3, 4])).toEqual([false, false, true, false]);
    expect(keepCircuits([false, true, false], [0, 2])).toEqual([false, false]);
  });

  it('a new Line joins nothing', () => {
    expect(keepCircuits(DAY, [0, 1, 2, 3, 4, null])).toEqual([...DAY, false]);
  });
});

describe('rounds', () => {
  const lines = (...counts: [number, number | null][]) => counts.map(([working, sets]) => ({ working, sets }));

  it('goes on to the next Line of the Circuit, wrapping', () => {
    const l = lines([0, null], [1, 3], [0, 3], [0, 3], [0, null]);
    expect(nextInRound(DAY, l, 1)).toBe(2);
    expect(nextInRound(DAY, lines([0, null], [1, 3], [1, 3], [1, 3], [0, null]), 3)).toBe(1);
  });

  it('skips a Line whose Sets count is met, and stops when none has room', () => {
    // Pushdown 3 Sets, Curl 4: the 4th round is Curl only.
    const l = lines([0, null], [3, 3], [3, 4], [3, 3], [0, null]);
    expect(nextInRound(DAY, l, 3)).toBe(2);
    expect(nextInRound(DAY, lines([0, null], [3, 3], [4, 4], [3, 3], [0, null]), 2)).toBeNull();
  });

  it('a Line in no Circuit goes nowhere', () => {
    expect(nextInRound(DAY, lines([1, null], [0, 3], [0, 3], [0, 3], [0, null]), 0)).toBeNull();
  });

  it('counts the round against the highest Sets count, or none', () => {
    expect(roundOf(DAY, lines([0, null], [1, 3], [0, 4], [0, null], [0, null]), 1)).toEqual({ round: 2, of: 4 });
    expect(roundOf(DAY, lines([0, null], [0, null], [0, null], [0, null], [0, null]), 2)).toEqual({ round: 1, of: null });
    expect(roundOf(DAY, lines([0, null], [0, 3], [0, 3], [0, 3], [0, null]), 0)).toBeNull();
  });
});
