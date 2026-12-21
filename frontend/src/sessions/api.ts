import { request } from '../api';
import { localToday } from '../dates';
import { isExercise, type Exercise } from '../exercises/api';
import { targetOf, type Target } from '../targets';

/** A Set as the screen has it: `id` names a saved Set; a new one has none. Weight is lb, as typed. */
export interface SetValues {
  id?: number;
  reps: number;
  weight: string;
  warmup: boolean;
  note: string | null;
}

export interface SavedSet extends SetValues {
  id: number;
}

export interface SessionLine {
  id: number;
  exercise: Exercise;
  /** The Day Line's Target as it stood at the Snapshot; null for none, and on extra Lines. */
  target: Target | null;
  /** In the same Circuit as the Line before it. */
  joined: boolean;
  /** How to perform the Line: its Day Line's Cue at the Snapshot, or null. */
  cue: string | null;
  sets: SavedSet[];
}

/** A dated record of work on a Day of one Routine. `turn_id` is null when it holds no Turn. */
export interface Session {
  id: number;
  date: string;
  routine: { id: number; name: string };
  day: { id: number; name: string };
  turn_id: number | null;
  /** Bumped by every write; a write from an older one is refused (`session_changed`). */
  version: number;
  lines: SessionLine[];
}

/**
 * A Line of a new Session: one of the Day's Lines (the Snapshot), or an extra Exercise by id or by
 * the name typed (a live Exercise's name attaches it; a new name creates it). `joined` puts it in the
 * same Circuit as the Line before it; left out, a copy keeps its Day Line's Circuit where it still
 * follows a copy of that Circuit's Line, and an extra Line is in none.
 */
export type NewLine = ({ day_line_id: number } | { exercise_id: number } | { name: string }) & {
  sets: SetValues[];
  joined?: boolean;
};

/**
 * A Line of a saved Session, by id, or a new one (appended) by Exercise id or name. `joined` as on a
 * new Session; left out, a saved Line keeps its Circuit where it still follows a Line of it.
 */
export type LineWrite = ({ id: number } | { exercise_id: number } | { name: string }) & {
  sets: SetValues[];
  joined?: boolean;
};

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isNamed(v: unknown): v is { id: number; name: string } {
  return isObject(v) && typeof v.id === 'number' && typeof v.name === 'string';
}

function isSet(v: unknown): v is SavedSet {
  return (
    isObject(v) &&
    typeof v.id === 'number' &&
    typeof v.reps === 'number' &&
    typeof v.weight === 'string' &&
    typeof v.warmup === 'boolean' &&
    (v.note === null || typeof v.note === 'string')
  );
}

function expectLine(v: unknown): SessionLine {
  if (isObject(v) && typeof v.id === 'number' && isExercise(v.exercise) && Array.isArray(v.sets) && v.sets.every(isSet)) {
    const target = targetOf(v.target);
    // An older answer has no `joined`: no Circuit.
    if (target !== false) {
      const cue = typeof v.cue === 'string' ? v.cue : null;
      return { id: v.id, exercise: v.exercise, target, joined: v.joined === true, cue, sets: v.sets };
    }
  }
  throw new Error('Unexpected answer from the API.');
}

function expectSession(v: unknown): Session {
  if (
    isObject(v) &&
    typeof v.id === 'number' &&
    typeof v.date === 'string' &&
    isNamed(v.routine) &&
    isNamed(v.day) &&
    (v.turn_id === null || typeof v.turn_id === 'number') &&
    typeof v.version === 'number' &&
    Array.isArray(v.lines)
  ) {
    return {
      id: v.id,
      date: v.date,
      routine: { id: v.routine.id, name: v.routine.name },
      day: { id: v.day.id, name: v.day.name },
      turn_id: v.turn_id,
      version: v.version,
      lines: v.lines.map(expectLine),
    };
  }
  throw new Error('Unexpected answer from the API.');
}

/** The Session on this civil date, whatever its Routine, or null. */
export async function getSessionOn(date: string): Promise<Session | null> {
  const body = await request('GET', `sessions/on/${date}`);
  return body === null ? null : expectSession(body);
}

/**
 * Save the first Set: creates the Session on `date` from the Snapshot of the suggested Day. Refused
 * if the Engaged Routine, the suggestion or the Day's Lines changed since the logger opened
 * (`routine_switched`, `suggestion_changed`, `day_changed`), or the date already has a Session
 * (`session_exists`).
 */
export async function createSession(body: {
  date: string;
  routineId: number;
  turnId: number;
  /** The Day picked instead of the suggested one (Pick another Day), if any. */
  dayId?: number;
  dayLines: number[];
  lines: NewLine[];
}): Promise<Session> {
  return expectSession(
    await request('POST', 'sessions', {
      date: body.date,
      today: localToday(),
      routine_id: body.routineId,
      turn_id: body.turnId,
      ...(body.dayId === undefined ? {} : { day_id: body.dayId }),
      day_lines: body.dayLines,
      lines: body.lines,
    }),
  );
}

/**
 * Make the Session's Lines and Sets these, from the version the screen shows. Null means no Set was
 * left, so the Session is gone. Refused if it changed meanwhile (`session_changed`), a Set moved
 * Lines (`set_moved`), a removed Line has Sets (`line_has_sets`), or a new Line names a Retired
 * Exercise (`name_retired`). `dayId` changes the Session's Day (Change-Day): a relabel, re-pinning
 * its Turn; Lines and Sets are as given.
 */
export async function writeSession(session: Session, lines: LineWrite[], dayId?: number): Promise<Session | null> {
  const body = await request('PUT', `sessions/${session.id}`, {
    version: session.version,
    ...(dayId === undefined ? {} : { day_id: dayId }),
    lines,
  });
  return body === null ? null : expectSession(body);
}

/** Delete the Session with its Lines and Sets. Skips it replaced are not restored. */
export async function deleteSession(id: number): Promise<void> {
  await request('DELETE', `sessions/${id}`);
}

/** The Session Last-time comes from (spec §4.8): its date, and its Sets of the Exercise by Line. */
export interface LastTimeSession {
  date: string;
  lines: { sets: SavedSet[] }[];
}

/**
 * Last-time of an Exercise and the prefill source: Last-time's first Working Set, or its first Set.
 * Both null when nothing earlier has a Set of it. `exercise_id` is null for a name no Exercise has.
 */
export interface LastTime {
  exercise_id: number | null;
  last_time: LastTimeSession | null;
  prefill: { reps: number; weight: string } | null;
}

function expectLastTime(v: unknown): LastTime {
  if (
    isObject(v) &&
    (v.exercise_id === null || typeof v.exercise_id === 'number') &&
    (v.last_time === null ||
      (isObject(v.last_time) &&
        typeof v.last_time.date === 'string' &&
        Array.isArray(v.last_time.lines) &&
        v.last_time.lines.every((l: unknown) => isObject(l) && Array.isArray(l.sets) && l.sets.every(isSet)))) &&
    (v.prefill === null ||
      (isObject(v.prefill) && typeof v.prefill.reps === 'number' && typeof v.prefill.weight === 'string'))
  ) {
    const last = v.last_time as LastTimeSession | null;
    const prefill = v.prefill as LastTime['prefill'];
    return {
      exercise_id: v.exercise_id,
      last_time: last && { date: last.date, lines: last.lines.map((l) => ({ sets: l.sets })) },
      prefill: prefill && { reps: prefill.reps, weight: prefill.weight },
    };
  }
  throw new Error('Unexpected answer from the API.');
}

/**
 * Last-time of an Exercise for a Session being logged on `before` on the Day `dayId`: the latest
 * earlier Session on that same Day with a Set of it. Name it by id, or by the name typed on a Line
 * not yet saved.
 */
export async function getLastTime(
  before: string,
  dayId: number,
  exercise: { id: number } | { name: string },
): Promise<LastTime> {
  const which = 'id' in exercise ? `exercise_id=${exercise.id}` : `name=${encodeURIComponent(exercise.name)}`;
  return expectLastTime(await request('GET', `last-time?before=${before}&day_id=${dayId}&${which}`));
}
