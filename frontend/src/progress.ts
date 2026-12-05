import type { LastTimeSession, SavedSet } from './sessions/api';

/** How a saved Set compares with its counterpart in Last-time: up, down, or neither (null). */
export type Progress = 'up' | 'down' | null;

/** Compare two Sets: Weight decides, and Reps only when the Weight is the same. */
export function compareSet(set: { weight: string; reps: number }, before: { weight: string; reps: number }): Progress {
  const weight = Number(set.weight) - Number(before.weight);
  if (Number.isNaN(weight)) return null;
  if (weight !== 0) return weight > 0 ? 'up' : 'down';
  if (set.reps !== before.reps) return set.reps > before.reps ? 'up' : 'down';
  return null;
}

/**
 * The Progress of each of a Line's Sets against Last-time. The Nth Working Set is compared with
 * Last-time's Nth Working Set, and the Nth Warmup with its Nth Warmup, taking Last-time's Sets in
 * recorded order across its Lines. A Set with no counterpart there, or with no Last-time, is null.
 */
export function progressOf(sets: SavedSet[], last: LastTimeSession | null | undefined): Progress[] {
  const earlier = last ? last.lines.flatMap((l) => l.sets) : [];
  const counterparts = { warmup: earlier.filter((s) => s.warmup), working: earlier.filter((s) => !s.warmup) };
  const seen = { warmup: 0, working: 0 };
  return sets.map((s) => {
    const mark = s.warmup ? 'warmup' : 'working';
    const before = counterparts[mark][seen[mark]++];
    return before ? compareSet(s, before) : null;
  });
}
