/**
 * Circuits (#57): a run of adjacent Lines done in rounds, one Set of each in turn. A Line's `joined`
 * puts it in the same Circuit as the Line before it, so a Circuit is adjacent and at least two Lines
 * long; the first Line joins nothing.
 */

/** Which Circuit each Line is in, as the index of its first Line; null for none. */
export function circuitKeys(joined: readonly boolean[]): (number | null)[] {
  const keys: (number | null)[] = [];
  joined.forEach((j, i) => {
    if (j && i > 0) keys.push(keys[i - 1]!);
    else keys.push(joined[i + 1] ? i : null);
  });
  return keys;
}

/** `joined` from Circuit keys: a Line joins when it is in the same Circuit as the Line before it. */
function joinedOf(keys: readonly (number | null)[]): boolean[] {
  return keys.map((k, i) => i > 0 && k !== null && k === keys[i - 1]);
}

/**
 * Move Line `index` one place (`by`), with the Circuits that follow (spec: moving a Line inside a
 * Circuit's span joins it; moving it out leaves it). The moved Line joins a Circuit it lands inside;
 * it stays in its own while still next to another Line of it; otherwise it is in none. The other
 * Lines keep theirs. Answers the new order (as old indexes) and `joined`.
 */
export function moveLine(joined: readonly boolean[], index: number, by: -1 | 1): { order: number[]; joined: boolean[] } {
  const order = joined.map((_, i) => i);
  order.splice(index + by, 0, ...order.splice(index, 1));
  const was = circuitKeys(joined);
  const keys: (number | null)[] = order.map((i) => was[i]!);
  const at = index + by;
  const before = keys[at - 1] ?? null;
  const after = keys[at + 1] ?? null;
  const own = keys[at]!;
  if (before !== null && before === after) keys[at] = before;
  else if (own === null || (before !== own && after !== own)) keys[at] = null;
  return { order, joined: joinedOf(keys) };
}

/** Each Line in the new order (as old indexes) keeps its Circuit where it still follows a Line of it. */
export function keepCircuits(joined: readonly boolean[], order: readonly (number | null)[]): boolean[] {
  const was = circuitKeys(joined);
  return joinedOf(order.map((i) => (i === null ? null : was[i]!)));
}

/** The Lines of the Circuit Line `index` is in, as indexes in order; empty when it is in none. */
export function circuitOf(joined: readonly boolean[], index: number): number[] {
  const keys = circuitKeys(joined);
  const key = keys[index];
  if (key === null || key === undefined) return [];
  return keys.flatMap((k, i) => (k === key ? [i] : []));
}

/** A Line as the rounds see it: its Working Sets and its Target's Sets count, if any. */
export interface RoundLine {
  working: number;
  sets: number | null;
}

const hasRoom = (l: RoundLine) => l.sets === null || l.working < l.sets;

/**
 * Where the logger goes after a Working Set on Line `index` (its `working` already counting that
 * Set): the next Line of its Circuit, wrapping, that still has room (no Sets count, or fewer Working
 * Sets than it). Null when it is in no Circuit or no other Line has room.
 */
export function nextInRound(joined: readonly boolean[], lines: readonly RoundLine[], index: number): number | null {
  const members = circuitOf(joined, index);
  const at = members.indexOf(index);
  if (at < 0) return null;
  for (let step = 1; step < members.length; step++) {
    const i = members[(at + step) % members.length]!;
    if (hasRoom(lines[i]!)) return i;
  }
  return null;
}

/**
 * The round Line `index` is on: its Working Sets + 1, of the highest Sets count in its Circuit
 * (null when no Line has one). Null when it is in no Circuit.
 */
export function roundOf(
  joined: readonly boolean[],
  lines: readonly RoundLine[],
  index: number,
): { round: number; of: number | null } | null {
  const members = circuitOf(joined, index);
  if (members.length === 0) return null;
  const counts = members.flatMap((i) => (lines[i]!.sets === null ? [] : [lines[i]!.sets!]));
  return { round: lines[index]!.working + 1, of: counts.length ? Math.max(...counts) : null };
}

/** Where a Line sits in its Circuit, for the bracket: none, its first, a middle one, or its last. */
export type CircuitPlace = 'start' | 'middle' | 'end' | null;

export function circuitPlaces(joined: readonly boolean[]): CircuitPlace[] {
  return joined.map((j, i) => {
    const next = joined[i + 1] ?? false;
    if (!j) return next ? 'start' : null;
    return next ? 'middle' : 'end';
  });
}
