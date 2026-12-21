import { useEffect, useState, type FormEvent } from 'react';
import { messageOf } from '../api';
import { ago, shownDate } from '../dates';
import { listExercises, type Exercise } from '../exercises/api';
import { getRoutine, type Day } from '../routines/api';
import { getLastTime, type LastTime, type SavedSet, type Session, type SetValues } from '../sessions/api';
import { circuitPlaces, nextInRound, roundOf } from '../circuits';
import { progressOf } from '../progress';
import { formatStep, stepOf, totalSets, type Target } from '../targets';
import type { Suggestion } from './api';

/**
 * A Line on the screen before the first Set: a copy of one of the Day's Lines, or one typed by name.
 * `joined` puts it in the same Circuit as the Line before it.
 */
export type DraftLine = ({ key: string; dayLineId: number; exercise: Exercise } | { key: string; name: string }) & {
  joined: boolean;
};

/**
 * What the logger has open: the suggested Day before its first Set (nothing saved yet; the screen's
 * Lines start as the Day's), or a Session. `date` is the logger's date field, filled with the
 * browser's today when it opens.
 */
export type Logging =
  | {
      kind: 'draft';
      routine: { id: number; name: string };
      suggestion: Suggestion;
      day: Day;
      date: string;
      lines: DraftLine[];
    }
  | { kind: 'session'; session: Session };

/** What the logger asks of Today. Each resolves true when it was done. */
export interface LoggerActions {
  saveSet: (lineIndex: number, set: SetValues) => Promise<boolean>;
  /** Edit a saved Set's fields, or delete it (null). */
  editSet: (lineIndex: number, setIndex: number, set: SetValues | null) => Promise<boolean>;
  /** Move a saved Set earlier (-1) or later (1) within its Line. */
  moveSet: (lineIndex: number, setIndex: number, by: -1 | 1) => Promise<boolean>;
  /** Add a Line at the end: a live Exercise's name attaches it; a new name creates it. */
  addLine: (name: string) => Promise<boolean>;
  /** Remove a Line that has no Sets. */
  removeLine: (lineIndex: number) => Promise<boolean>;
  /** Put Line `lineIndex` in the same Circuit as the Line before it, or take it out (`joined` false). */
  setJoined: (lineIndex: number, joined: boolean) => Promise<boolean>;
  deleteSession: () => Promise<boolean>;
  /** Change-Day: relabel the Session to another Day of its Routine. */
  changeDay: (dayId: number) => Promise<boolean>;
  changeDate: (date: string) => void;
  close: () => void;
}

interface ScreenLine {
  key: string;
  name: string;
  /** Its Exercise, by id; or by the name typed, for a Line added before the first Set. */
  exercise: { id: number } | { name: string };
  /** The plan for the Line: its Day Line's, before the first Set; the Session Line's copy after. */
  target: Target | null;
  /** In the same Circuit as the Line before it. */
  joined: boolean;
  /** How to perform the Line: its Day Line's, before the first Set; the Session Line's copy after. */
  cue: string | null;
  sets: SavedSet[];
}

const normalised = (name: string) => name.trim().replace(/\s+/g, ' ');

function screenLines(logging: Logging): ScreenLine[] {
  if (logging.kind === 'draft') {
    const targets = new Map(logging.day.lines.map((l) => [l.id, l.target]));
    const cues = new Map(logging.day.lines.map((l) => [l.id, l.cue]));
    return logging.lines.map((l) =>
      'name' in l
        ? {
            key: l.key,
            name: normalised(l.name),
            exercise: { name: normalised(l.name) },
            target: null,
            joined: l.joined,
            cue: null,
            sets: [],
          }
        : {
            key: l.key,
            name: l.exercise.name,
            exercise: { id: l.exercise.id },
            target: targets.get(l.dayLineId) ?? null,
            joined: l.joined,
            cue: cues.get(l.dayLineId) ?? null,
            sets: [],
          },
    );
  }
  return logging.session.lines.map((l) => ({
    key: `s${l.id}`,
    name: l.exercise.name,
    exercise: { id: l.exercise.id },
    target: l.target,
    joined: l.joined,
    cue: l.cue,
    sets: l.sets,
  }));
}

/** The Lines as the rounds of a Circuit see them. */
function roundLines(lines: ScreenLine[]) {
  return lines.map((l) => ({ working: workingOf(l.sets), sets: l.target ? totalSets(l.target) : null }));
}

function workingOf(sets: SavedSet[]): number {
  return sets.filter((s) => !s.warmup).length;
}

/**
 * Lines of one Exercise share Last-time: this names it, as `id:7` or `name:Back Squat` (the name as
 * typed, normalised; the API matches it case-insensitively).
 */
function exerciseKey(line: ScreenLine): string {
  return 'id' in line.exercise ? `id:${line.exercise.id}` : `name:${line.exercise.name}`;
}

/** Last-time is per Day and Exercise: `7|id:3` is Exercise 3 on Day 7. */
function lastTimeKey(dayId: number, exercise: string): string {
  return `${dayId}|${exercise}`;
}

function splitLastTimeKey(key: string): [number, string] {
  const bar = key.indexOf('|');
  return [Number(key.slice(0, bar)), key.slice(bar + 1)];
}

/** The Exercise an `exerciseKey` names, as Last-time is asked for it. */
function exerciseOfKey(key: string): { id: number } | { name: string } {
  return key.startsWith('id:') ? { id: Number(key.slice(3)) } : { name: key.slice(5) };
}

/**
 * Prefill of a new Set (spec §4.8). With no Set yet on the Line: with a Target, its first step's
 * fewest Reps, and its Weight or else Last-time's; else Last-time's first Working Set (or first Set);
 * else empty. After that, the Line's previous Set, except where the next Working Set starts a later
 * step of the Target: then that step's fewest Reps, and its Weight or else the previous Set's. The
 * mark and Note are never prefilled.
 */
function prefillOf(line: ScreenLine | undefined, last: LastTime | undefined): { weight: string; reps: string } {
  const previous = line?.sets.at(-1);
  const target = line?.target;
  if (target) {
    const at = stepOf(target, workingOf(line.sets));
    const step = target.steps[at.index]!;
    if (!previous) return { weight: step.weight ?? last?.prefill?.weight ?? '', reps: String(step.reps_min) };
    if (at.first && at.index > 0) return { weight: step.weight ?? previous.weight, reps: String(step.reps_min) };
  }
  if (previous) return { weight: previous.weight, reps: String(previous.reps) };
  if (last?.prefill) return { weight: last.prefill.weight, reps: String(last.prefill.reps) };
  return { weight: '', reps: '' };
}

/**
 * The Line's Target, with how many Working Sets are saved against all its steps when they have a
 * count. With several steps, the step the next Working Set is in is marked.
 */
function TargetLine({ target, sets }: { target: Target; sets: SavedSet[] }) {
  const working = workingOf(sets);
  const total = totalSets(target);
  const current = stepOf(target, working).index;
  return (
    <p className="target">
      Target{' '}
      {target.steps.length === 1
        ? formatStep(target.steps[0]!)
        : target.steps.map((step, i) => (
            <span key={i}>
              {i > 0 && ', '}
              {i === current ? (
                <strong className="current-step" aria-current="step">
                  {formatStep(step)}
                </strong>
              ) : (
                formatStep(step)
              )}
            </span>
          ))}
      {total !== null && (
        <span className="quiet">
          {' '}
          · {working} of {total} Working Sets
        </span>
      )}
    </p>
  );
}

/**
 * The Line's Cue: how to perform it. Cut to a few lines, so the screen keeps its shape; tapping it
 * shows the rest, and tapping again cuts it again.
 */
function CueText({ cue }: { cue: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className={open ? 'cue' : 'cue clamped'} aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="visually-hidden">Cue: </span>
      {cue}
    </button>
  );
}

/**
 * The Last-time card (spec §5): the date and how long before this Session it was, then every Set of
 * the Exercise grouped by Line, Warmups marked. Notes are a dot per Set and a count in the header;
 * tapping the card shows them all under their Sets, and tapping again hides them, so collapsed it
 * stays the same size however many Notes there are. Routine and Day are not shown.
 */
function LastTimeCard({ last, failed, on, today }: { last: LastTime | undefined; failed: boolean; on: string; today: string }) {
  const [open, setOpen] = useState(false);
  const session = last?.last_time;
  const notes = session ? session.lines.flatMap((l) => l.sets).filter((s) => s.note).length : 0;

  return (
    // The Notes toggle is the header's button; a tap anywhere else on the card does the same.
    <section
      className={notes > 0 ? 'last-time has-notes' : 'last-time'}
      aria-label="Last time"
      onClick={() => notes > 0 && setOpen(!open)}
    >
      <header className="last-time-head">
        <span className="eyebrow">Last time</span>
        {session && (
          <>
            <span>{shownDate(session.date, today)}</span>
            <span className="quiet">{ago(session.date, on)}</span>
          </>
        )}
        {notes > 0 && (
          <button type="button" className="notes-toggle" aria-expanded={open}>
            · {notes} {notes === 1 ? 'Note' : 'Notes'}
          </button>
        )}
      </header>
      {failed ? (
        <p className="quiet">Last time couldn’t be loaded.</p>
      ) : !last ? (
        <p className="quiet">Loading…</p>
      ) : !session ? (
        <p className="quiet">No earlier Sets</p>
      ) : (
        session.lines.map((l, i) => (
          <ol key={i} className="chips last-sets" aria-label={`Line ${i + 1}`}>
            {l.sets.map((s) => (
              <li key={s.id} className={s.warmup ? 'chip set warmup' : 'chip set'}>
                {s.weight} × {s.reps}
                {s.warmup && <span className="visually-hidden"> Warmup</span>}
                {s.note && (
                  <span className="note-dot">
                    <span aria-hidden="true">•</span>
                    <span className="visually-hidden"> Note</span>
                  </span>
                )}
                {open && s.note && <span className="last-note">{s.note}</span>}
              </li>
            ))}
          </ol>
        ))
      )}
    </section>
  );
}

/** Step a typed number, never below `min`. Empty or unreadable counts as 0. */
function step(value: string, by: number, min: number): string {
  const n = Number(value.trim() === '' ? 0 : value);
  const next = Math.max(min, (Number.isFinite(n) ? n : 0) + by);
  return String(Math.round(next * 1000) / 1000);
}

/** The values typed into Set inputs, as the API takes them. */
function values(weight: string, reps: string, warmup: boolean, note: string): SetValues {
  return { reps: Number(reps), weight: weight.trim(), warmup, note: note.trim() === '' ? null : note.trim() };
}

/** Weight (−5 / +5) and Reps (−1 / +1) steppers with directly editable values. */
function Steppers({
  prefix,
  weight,
  reps,
  setWeight,
  setReps,
}: {
  prefix: string;
  weight: string;
  reps: string;
  setWeight: (v: string) => void;
  setReps: (v: string) => void;
}) {
  return (
    <>
      <div className="stepper">
        <label htmlFor={`${prefix}weight`}>Weight (lb)</label>
        <div className="row">
          <button type="button" className="secondary" aria-label="Weight −5" onClick={() => setWeight(step(weight, -5, 0))}>
            −5
          </button>
          <input
            id={`${prefix}weight`}
            inputMode="decimal"
            autoComplete="off"
            value={weight}
            required
            onChange={(e) => setWeight(e.target.value)}
          />
          <button type="button" className="secondary" aria-label="Weight +5" onClick={() => setWeight(step(weight, 5, 0))}>
            +5
          </button>
        </div>
      </div>
      <div className="stepper">
        <label htmlFor={`${prefix}reps`}>Reps</label>
        <div className="row">
          <button type="button" className="secondary" aria-label="Reps −1" onClick={() => setReps(step(reps, -1, 1))}>
            −1
          </button>
          <input
            id={`${prefix}reps`}
            inputMode="numeric"
            autoComplete="off"
            value={reps}
            required
            onChange={(e) => setReps(e.target.value)}
          />
          <button type="button" className="secondary" aria-label="Reps +1" onClick={() => setReps(step(reps, 1, 1))}>
            +1
          </button>
        </div>
      </div>
    </>
  );
}

function WarmupToggle({ warmup, setWarmup }: { warmup: boolean; setWarmup: (v: boolean) => void }) {
  return (
    <div className="row">
      <button type="button" className="secondary toggle" aria-pressed={warmup} onClick={() => setWarmup(!warmup)}>
        {warmup ? 'Warmup' : 'Working'}
      </button>
    </div>
  );
}

/**
 * The edit sheet a Set chip opens: every field, Save, Delete, and moving the Set earlier or later in
 * its Line. The full Note is here.
 */
function SetSheet({
  set,
  number,
  count,
  busy,
  onSave,
  onDelete,
  onMove,
  onCancel,
}: {
  set: SavedSet;
  number: number;
  count: number;
  busy: boolean;
  onSave: (values: SetValues) => void;
  onDelete: () => void;
  onMove: (by: -1 | 1) => void;
  onCancel: () => void;
}) {
  const [weight, setWeight] = useState(set.weight);
  const [reps, setReps] = useState(String(set.reps));
  const [warmup, setWarmup] = useState(set.warmup);
  const [note, setNote] = useState(set.note ?? '');

  return (
    <form
      className="sheet"
      role="dialog"
      aria-label={`Set ${number}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ ...values(weight, reps, warmup, note), id: set.id });
      }}
    >
      <h4>Set {number}</h4>
      <Steppers prefix="edit-" weight={weight} reps={reps} setWeight={setWeight} setReps={setReps} />
      <WarmupToggle warmup={warmup} setWarmup={setWarmup} />
      <label htmlFor="edit-note">Note</label>
      <input id="edit-note" value={note} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
      <div className="row actions">
        <button type="submit" disabled={busy}>
          Save
        </button>
        <button type="button" className="secondary" disabled={busy || number === 1} onClick={() => onMove(-1)}>
          Earlier
        </button>
        <button type="button" className="secondary" disabled={busy || number === count} onClick={() => onMove(1)}>
          Later
        </button>
        <button type="button" className="secondary danger" disabled={busy} onClick={onDelete}>
          Delete
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Change-Day: every Day still belonging to the Session's Routine, on or off the rotation. */
function ChangeDay({
  session,
  busy,
  onChange,
  onCancel,
}: {
  session: Session;
  busy: boolean;
  onChange: (dayId: number) => void;
  onCancel: () => void;
}) {
  const [days, setDays] = useState<{ id: number; name: string }[] | null>(null);
  const [dayId, setDayId] = useState(session.day.id);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    getRoutine(session.routine.id).then(
      (r) => current && setDays(r.days),
      (e: unknown) => current && setLoadError(messageOf(e)),
    );
    return () => {
      current = false;
    };
  }, [session.routine.id]);

  return (
    <form
      className="add-line"
      onSubmit={(e) => {
        e.preventDefault();
        onChange(dayId);
      }}
    >
      {loadError ? (
        <p className="refusal">{loadError}</p>
      ) : !days ? (
        <p className="quiet">Loading…</p>
      ) : (
        <>
          <label htmlFor="change-day">Day</label>
          <select id="change-day" value={dayId} onChange={(e) => setDayId(Number(e.target.value))}>
            {days.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <p className="quiet">Lines and Sets stay as they are.</p>
        </>
      )}
      <div className="row actions">
        <button type="submit" disabled={busy || !days || dayId === session.day.id}>
          Change
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** + Line: type a name; a live Exercise's name attaches it, a new one creates it. Pickers hide Retired. */
function AddLine({ busy, onAdd, onCancel }: { busy: boolean; onAdd: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [picks, setPicks] = useState<Exercise[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    listExercises({ retired: false }).then(
      (list) => current && setPicks(list),
      (e: unknown) => current && setLoadError(messageOf(e)),
    );
    return () => {
      current = false;
    };
  }, []);

  return (
    <form
      className="add-line"
      onSubmit={(e) => {
        e.preventDefault();
        if (normalised(name)) onAdd(name);
      }}
    >
      <label htmlFor="add-line">Exercise</label>
      <div className="row">
        <input id="add-line" list="add-line-picks" value={name} autoComplete="off" required onChange={(e) => setName(e.target.value)} />
        <datalist id="add-line-picks">
          {picks.map((e) => (
            <option key={e.id} value={e.name} />
          ))}
        </datalist>
        <button type="submit" disabled={busy}>
          Add
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {loadError && <p className="quiet">{loadError}</p>}
    </form>
  );
}

/**
 * Today, logging (spec §5, Focus layout): one Line at a time. A chip strip of the Lines with their
 * Set counts and + Line; the current Line's Exercise, today's Sets as chips (Warmups tinted, a Note as
 * a dot; tapping one opens its edit sheet), Weight (−5 / +5) and Reps (−1 / +1) steppers with editable
 * values, a Warmup toggle, a Note and a large Save Set N; Previous and Next Line, and Remove Line
 * while the Line has no Sets. Delete Session once there is one.
 *
 * A Set chip's outline is green when it is up on Last-time and salmon when it is down (see
 * `progressOf`).
 *
 * A Circuit's chips share an underline, and its Lines show the round. After a Working Set on one of
 * them, the logger goes on to the next Line of the round with room (see `nextInRound`); a Warmup
 * stays. Circuit with / Split from the next Line joins or splits them.
 *
 * Under the Target, the Line's Cue, cut short until tapped. Above the inputs, the Last-time card of
 * the Line's Exercise. Weight and Reps are prefilled per §4.8 until typed over: after a save that is
 * the Set just saved; on another Line, its own previous Set or Last-time. The mark resets to Working
 * and the Note to blank.
 */
export function Logger({
  logging,
  today,
  busy,
  actions,
}: {
  logging: Logging;
  today: string;
  busy: boolean;
  actions: LoggerActions;
}) {
  const lines = screenLines(logging);
  const [current, setCurrent] = useState(0);
  /** Weight and Reps as typed on this Line; null shows the prefill. */
  const [typedWeight, setWeight] = useState<string | null>(null);
  const [typedReps, setReps] = useState<string | null>(null);
  /** Last-time by Day and Exercise (see `lastTimeKey`), for this Session's date; null if it failed to load. */
  const [lastTimes, setLastTimes] = useState<Record<string, LastTime | null>>({});
  const [warmup, setWarmup] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [changingDay, setChangingDay] = useState(false);

  const index = Math.min(current, Math.max(0, lines.length - 1));
  const line = lines[index];
  const routine = logging.kind === 'draft' ? logging.routine : logging.session.routine;
  const dayName = logging.kind === 'draft' ? logging.day.name : logging.session.day.name;
  const dayId = logging.kind === 'draft' ? logging.day.id : logging.session.day.id;
  const date = logging.kind === 'draft' ? logging.date : logging.session.date;
  const editedSet = line && editing !== null ? line.sets[editing] : undefined;
  const lastKey = line && lastTimeKey(dayId, exerciseKey(line));
  const last = lastKey === undefined ? undefined : lastTimes[lastKey];
  const prefill = prefillOf(line, last ?? undefined);
  /** Each of today's Sets on the Line, up or down on its counterpart in Last-time. */
  const progress = line ? progressOf(line.sets, last?.last_time) : [];
  const weight = typedWeight ?? prefill.weight;
  const reps = typedReps ?? prefill.reps;
  const joined = lines.map((l) => l.joined);
  const places = circuitPlaces(joined);
  const round = line ? roundOf(joined, roundLines(lines), index) : null;
  const next = lines[index + 1];

  // Last-time of the Line's Exercise on this Day, once per Exercise and Day (Change-Day asks again);
  // it is strictly before this Session's date.
  useEffect(() => {
    if (lastKey === undefined || lastKey in lastTimes) return;
    let current = true;
    const [day, exercise] = splitLastTimeKey(lastKey);
    getLastTime(date, day, exerciseOfKey(exercise)).then(
      // Under the Exercise's id too, so a typed Line keeps its card once the first Set saves it.
      (found) =>
        current &&
        setLastTimes((all) => ({
          ...all,
          [lastKey]: found,
          ...(found.exercise_id === null ? {} : { [lastTimeKey(day, `id:${found.exercise_id}`)]: found }),
        })),
      () => current && setLastTimes((all) => ({ ...all, [lastKey]: null })),
    );
    return () => {
      current = false;
    };
  }, [date, lastKey, lastTimes]);

  function clearInputs() {
    setWeight(null);
    setReps(null);
    setWarmup(false);
    setNote('');
    // A Last-time that failed to load is asked again on the next visit.
    setLastTimes((all) => Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)));
  }

  function goTo(i: number) {
    setEditing(null);
    if (i === index) return;
    setCurrent(i);
    clearInputs();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const saved = values(weight, reps, warmup, note);
    if (await actions.saveSet(index, saved)) {
      // In a Circuit, a Working Set goes on to the next Line of the round that has room.
      const counted = roundLines(lines).map((l, i) => (i === index ? { ...l, working: l.working + 1 } : l));
      const onward = saved.warmup ? null : nextInRound(joined, counted, index);
      if (onward !== null) {
        goTo(onward);
        return;
      }
      // The prefill is now the Set just saved.
      setWeight(null);
      setReps(null);
      setWarmup(false);
      setNote('');
    }
  }

  async function onAdd(name: string) {
    if (await actions.addLine(name)) {
      setAdding(false);
      goTo(lines.length); // the new Line, at the end
    }
  }

  return (
    <section className="logger" aria-label="Logger">
      <header className="logger-head">
        <p className="eyebrow">{routine.name}</p>
        <h2 className="logger-day">{dayName}</h2>
        {logging.kind === 'draft' && logging.day.id !== logging.suggestion.day_id && (
          <p className="quiet">Suggested: {logging.suggestion.day_name}</p>
        )}
        {logging.kind === 'draft' ? (
          <div className="row logger-date">
            <label htmlFor="logger-date">Date</label>
            <input
              id="logger-date"
              type="date"
              value={date}
              max={today}
              required
              onChange={(e) => e.target.value && actions.changeDate(e.target.value)}
            />
            <button type="button" className="secondary" onClick={actions.close}>
              Close
            </button>
          </div>
        ) : (
          <div className="row logger-date">
            <p className="quiet">{date === today ? 'Today' : shownDate(date, today)}</p>
            <button type="button" className="secondary" aria-expanded={changingDay} onClick={() => setChangingDay(!changingDay)}>
              Change Day…
            </button>
            {date !== today && (
              <button type="button" className="secondary" onClick={actions.close}>
                Back to today
              </button>
            )}
          </div>
        )}
        {logging.kind === 'session' && changingDay && (
          <ChangeDay
            session={logging.session}
            busy={busy}
            onChange={(dayId) => void actions.changeDay(dayId).then((ok) => ok && setChangingDay(false))}
            onCancel={() => setChangingDay(false)}
          />
        )}
      </header>

      <nav className="chips line-strip" aria-label="Lines">
        {lines.map((l, i) => (
          <button
            key={l.key}
            type="button"
            className={places[i] ? `chip in-circuit circuit-${places[i]}` : 'chip'}
            aria-current={i === index ? 'true' : undefined}
            title={l.name}
            onClick={() => goTo(i)}
          >
            <span className="chip-name">{l.name}</span> <span className="count">{l.sets.length}</span>
            {places[i] && <span className="visually-hidden"> (in a Circuit)</span>}
          </button>
        ))}
        <button type="button" className="chip add" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          + Line
        </button>
      </nav>
      {adding && <AddLine busy={busy} onAdd={(name) => void onAdd(name)} onCancel={() => setAdding(false)} />}

      {!line ? (
        <p className="quiet">{dayName} has no Lines. Add one with + Line.</p>
      ) : (
        <>
          <h3 className="exercise-name">{line.name}</h3>
          {round && (
            <p className="round">
              Circuit · Round {round.round}
              {round.of !== null && ` of ${round.of}`}
            </p>
          )}
          {line.target && <TargetLine target={line.target} sets={line.sets} />}
          {line.cue && <CueText key={line.key} cue={line.cue} />}

          <LastTimeCard key={lastKey} last={last ?? undefined} failed={last === null} on={date} today={today} />

          {line.sets.length > 0 && (
            <ol className="chips sets" aria-label="Today’s Sets">
              {line.sets.map((s, i) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className={['chip set', s.warmup && 'warmup', progress[i]].filter(Boolean).join(' ')}
                    aria-expanded={editing === i}
                    onClick={() => setEditing(editing === i ? null : i)}
                  >
                    {s.weight} × {s.reps}
                    {s.warmup && <span className="visually-hidden"> Warmup</span>}
                    {progress[i] && (
                      <span className="visually-hidden">{progress[i] === 'up' ? ' Up on last time' : ' Down on last time'}</span>
                    )}
                    {s.note && (
                      <span className="note-dot">
                        <span aria-hidden="true">•</span>
                        <span className="visually-hidden"> Note</span>
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ol>
          )}

          {editedSet && editing !== null && (
            <SetSheet
              key={`${editedSet.id}-${editing}`}
              set={editedSet}
              number={editing + 1}
              count={line.sets.length}
              busy={busy}
              onSave={(v) => void actions.editSet(index, editing, v).then((ok) => ok && setEditing(null))}
              onDelete={() => void actions.editSet(index, editing, null).then((ok) => ok && setEditing(null))}
              onMove={(by) => void actions.moveSet(index, editing, by).then((ok) => ok && setEditing(editing + by))}
              onCancel={() => setEditing(null)}
            />
          )}

          <form className="set-form" onSubmit={(e) => void onSubmit(e)}>
            <Steppers prefix="" weight={weight} reps={reps} setWeight={setWeight} setReps={setReps} />
            <WarmupToggle warmup={warmup} setWarmup={setWarmup} />
            <label htmlFor="note">Note</label>
            <input id="note" value={note} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            <button type="submit" className="save-set" disabled={busy}>
              Save Set {line.sets.length + 1}
            </button>
          </form>

          <div className="row line-nav">
            <button type="button" className="secondary" disabled={index === 0} onClick={() => goTo(index - 1)}>
              Previous Line
            </button>
            <button
              type="button"
              className="secondary"
              disabled={index === lines.length - 1}
              onClick={() => goTo(index + 1)}
            >
              Next Line
            </button>
          </div>
          {next && (
            <div className="row actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void actions.setJoined(index + 1, !next.joined)}
              >
                {next.joined ? `Split from ${next.name}` : `Circuit with ${next.name}`}
              </button>
            </div>
          )}
          {line.sets.length === 0 && (
            <div className="row actions">
              <button
                type="button"
                className="secondary danger"
                disabled={busy}
                onClick={() =>
                  void actions.removeLine(index).then((ok) => {
                    if (!ok) return;
                    setEditing(null);
                    clearInputs(); // another Line takes this place
                  })
                }
              >
                Remove Line
              </button>
            </div>
          )}
        </>
      )}

      {logging.kind === 'session' && (
        <div className="session-end">
          {confirmDelete ? (
            <div className="confirm" role="group" aria-label="Delete Session">
              <p>Delete this Session and all its Sets? This can’t be undone.</p>
              <div className="row actions">
                <button type="button" className="danger-solid" disabled={busy} onClick={() => void actions.deleteSession()}>
                  Delete Session
                </button>
                <button type="button" className="secondary" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="secondary danger" onClick={() => setConfirmDelete(true)}>
              Delete Session…
            </button>
          )}
        </div>
      )}
    </section>
  );
}
