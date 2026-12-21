import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { messageOf, Refused } from '../api';
import { listExercises, type Exercise } from '../exercises/api';
import {
  addLine,
  addTurn,
  clearCue,
  clearTarget,
  copyFrom,
  createDay,
  destroyDay,
  destroyRoutine,
  dropDay,
  duplicateDay,
  duplicateRoutine,
  getRoutine,
  putBackDay,
  removeLine,
  removeTurn,
  renameDay,
  reorderLines,
  reorderTurns,
  setCue,
  setTarget,
  type Day,
  type Line,
  type Routine,
  type RoutineDetail as Detail,
} from './api';
import { useRoutines } from './RoutinesContext';
import { circuitPlaces, moveLine } from '../circuits';
import { formatTarget, type Step, type Target } from '../targets';

/**
 * Routine detail (spec §5): Duplicate and Destroy for the Routine, the rotation as numbered Turns
 * with the next one marked, then the Days, each expandable to edit its Lines, to Drop it from or Put
 * it back on the rotation, to Duplicate it to a Routine and to Destroy it, and Create Day at the
 * bottom. Lines are added by typing an Exercise's name; the picker offers live Exercises only.
 */
export function RoutineDetail() {
  const routineId = useParams().routineId;
  // A fresh screen per Routine, so opening a duplicate starts from its own state.
  return <RoutineScreen key={routineId} routineId={Number(routineId)} />;
}

function RoutineScreen({ routineId }: { routineId: number }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Exercise[]>([]);

  const reload = useCallback(
    () => getRoutine(routineId).then(setDetail, (e: unknown) => setLoadError(messageOf(e))),
    [routineId],
  );

  useEffect(() => {
    void reload();
    listExercises({ retired: false }).then(setPicks, () => setPicks([]));
  }, [reload]);

  function dayChanged(day: Day) {
    setDetail((d) => d && { ...d, days: d.days.map((x) => (x.id === day.id ? day : x)) });
    // A name typed on a Line may have created an Exercise: offer it from now on.
    setPicks((list) => {
      const known = new Set(list.map((e) => e.id));
      const added = day.lines.map((l) => l.exercise).filter((e) => !e.retired && !known.has(e.id));
      return added.length ? [...list, ...added] : list;
    });
  }

  if (loadError) {
    return (
      <main className="screen">
        <p role="alert" className="refusal">
          {loadError}
        </p>
        <Link to="/routines">All Routines</Link>
      </main>
    );
  }
  if (!detail) {
    return (
      <main className="screen">
        <p className="quiet">Loading…</p>
      </main>
    );
  }

  return (
    <main className="screen">
      <p>
        <Link to="/routines">← Routines</Link>
      </p>
      <h1>
        {detail.name}
        {detail.engaged && <span className="engaged"> ● Engaged</span>}
      </h1>
      <RoutineActions routine={detail} />
      <RotationEditor detail={detail} onChanged={setDetail} onStale={reload} />
      <h2>Days</h2>
      {detail.days.length === 0 ? (
        <p className="quiet">No Days yet. Create the first one below.</p>
      ) : (
        <ul className="list" aria-label="Days">
          {detail.days.map((day) => (
            <DayItem
              key={day.id}
              day={day}
              routine={detail}
              onRotation={detail.rotation.some((t) => t.day_id === day.id)}
              picks={picks}
              routineDays={inRotationOrder(detail)}
              onChanged={dayChanged}
              onRotationChanged={setDetail}
              onStale={reload}
            />
          ))}
        </ul>
      )}
      <CreateDay routineId={detail.id} onCreated={reload} />
      <datalist id="exercise-picks">
        {[...picks]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((e) => (
            <option key={e.id} value={e.name} />
          ))}
      </datalist>
    </main>
  );
}

/** Duplicate the Routine under a new name (then open the copy), or Destroy it after confirming. */
function RoutineActions({ routine }: { routine: Routine }) {
  const { saved, removed } = useRoutines();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'duplicate' | 'destroy' | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
      if (mode === 'destroy') setMode(null);
    } finally {
      setBusy(false);
    }
  }

  const onDuplicate = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      const copy = await duplicateRoutine(routine.id, name);
      saved({ id: copy.id, name: copy.name, engaged: copy.engaged });
      void navigate(`/routines/${copy.id}`);
    });
  };

  const onDestroy = () =>
    act(async () => {
      try {
        await destroyRoutine(routine.id);
      } catch (e) {
        // Destroyed elsewhere already: the outcome asked for.
        if (!(e instanceof Refused && e.code === 'not_found')) throw e;
      }
      removed(routine.id);
      void navigate('/routines');
    });

  return (
    <section aria-label="Routine actions">
      {mode === 'duplicate' ? (
        <form onSubmit={onDuplicate}>
          <label htmlFor="duplicate-routine">Name of the new Routine</label>
          <div className="row">
            <input
              id="duplicate-routine"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              autoFocus
            />
            <button type="submit" disabled={busy}>
              Duplicate
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setMode(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
          <p className="quiet">Copies every Day with its Lines, and the rotation. No Sessions or Skips.</p>
        </form>
      ) : (
        <div className="row actions">
          <button
            type="button"
            className="secondary"
            aria-label={`Duplicate ${routine.name}`}
            disabled={busy}
            onClick={() => {
              setName(`${routine.name} copy`);
              setError(null);
              setMode('duplicate');
            }}
          >
            Duplicate
          </button>
          <button
            type="button"
            className="secondary danger"
            aria-label={`Destroy ${routine.name}`}
            disabled={busy || mode === 'destroy'}
            onClick={() => {
              setError(null);
              setMode('destroy');
            }}
          >
            Destroy
          </button>
        </div>
      )}
      {mode === 'destroy' && (
        <div className="confirm" role="group" aria-label={`Destroy ${routine.name}`}>
          <p>
            Destroy “{routine.name}” for good? Its Days, Lines and rotation go with it; its Exercises stay in the
            library. This can’t be undone.
          </p>
          <div className="row actions">
            <button type="button" className="danger-solid" disabled={busy} onClick={() => void onDestroy()}>
              Destroy for good
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => setMode(null)}>
              Keep it
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="refusal">
          {error}
        </p>
      )}
    </section>
  );
}

function CreateDay({ routineId, onCreated }: { routineId: number; onCreated: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await createDay(routineId, name);
      setName('');
      await onCreated();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="create" onSubmit={onSubmit}>
      <label htmlFor="new-day">New Day</label>
      <div className="row">
        <input
          id="new-day"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          placeholder="e.g. Push"
        />
        <button type="submit" disabled={saving}>
          Create Day
        </button>
      </div>
      {error && (
        <p role="alert" className="refusal">
          {error}
        </p>
      )}
    </form>
  );
}

interface RotationProps {
  detail: Detail;
  onChanged: (detail: Detail) => void;
  /** The rotation changed elsewhere: reload the Routine. */
  onStale: () => Promise<void>;
}

/** The rotation (spec §4.3): numbered Turns with ↑ / ↓ / ✕, and "Add a Turn for…" a Day. */
function RotationEditor({ detail, onChanged, onStale }: RotationProps) {
  const [dayId, setDayId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dayName = new Map(detail.days.map((d) => [d.id, d.name]));
  const turns = detail.rotation;

  async function act(action: () => Promise<Detail>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await action());
    } catch (e) {
      setError(messageOf(e));
      if (e instanceof Refused && (e.code === 'rotation_changed' || e.code === 'not_found')) await onStale();
    } finally {
      setBusy(false);
    }
  }

  function move(index: number, by: -1 | 1) {
    const ids = turns.map((t) => t.id);
    ids.splice(index + by, 0, ...ids.splice(index, 1));
    void act(() => reorderTurns(detail.id, ids));
  }

  const onAdd = (event: FormEvent) => {
    event.preventDefault();
    if (!dayId) return;
    void act(() => addTurn(detail.id, Number(dayId)));
  };

  return (
    <section aria-labelledby="rotation-heading">
      <h2 id="rotation-heading">Rotation</h2>
      {turns.length === 0 ? (
        <p className="quiet">
          Nothing is on the rotation.{detail.days.length > 0 ? ' Add a Turn for a Day below.' : ''}
        </p>
      ) : (
        <ol className="lines turns" aria-label="Rotation">
          {turns.map((turn, i) => {
            const label = `Turn ${i + 1}, ${dayName.get(turn.day_id) ?? ''}`;
            return (
              <li key={turn.id} className="line">
                <span className="position">{i + 1}</span>
                <span className="name">
                  {dayName.get(turn.day_id)}
                  {turn.id === detail.next_turn_id && <span className="next"> · next</span>}
                </span>
                <button
                  type="button"
                  className="icon"
                  aria-label={`Move ${label} up`}
                  disabled={busy || i === 0}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label={`Move ${label} down`}
                  disabled={busy || i === turns.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="icon danger"
                  aria-label={`Remove ${label}`}
                  disabled={busy}
                  onClick={() => void act(() => removeTurn(detail.id, turn.id))}
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {detail.days.length > 0 && (
        <form onSubmit={onAdd}>
          <label htmlFor="add-turn">Add a Turn for…</label>
          <div className="row">
            <select id="add-turn" value={dayId} onChange={(e) => setDayId(e.target.value)}>
              <option value="">Choose a Day</option>
              {detail.days.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <button type="submit" disabled={busy || !dayId}>
              Add Turn
            </button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="refusal">
          {error}
        </p>
      )}
    </section>
  );
}

interface DayProps {
  day: Day;
  /** The Routine the Day belongs to. */
  routine: Routine;
  /** Whether the Day has at least one Turn. */
  onRotation: boolean;
  picks: Exercise[];
  /** Every Day of the Routine, in rotation order: where a Line can copy its Target and Cue from. */
  routineDays: Day[];
  onChanged: (day: Day) => void;
  onRotationChanged: (detail: Detail) => void;
  /** The Day changed elsewhere: reload the Routine. */
  onStale: () => Promise<void>;
}

function DayItem({ day, routine, onRotation, picks, routineDays, onChanged, onRotationChanged, onStale }: DayProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'rename' | 'duplicate' | 'destroy' | null>(null);
  const [name, setName] = useState(day.name);
  const [exerciseName, setExerciseName] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** The refusal was that something pins the Day: offer Drop instead. */
  const [offerDrop, setOfferDrop] = useState(false);
  /** Where the last copy into another Routine went. */
  const [copied, setCopied] = useState<{ routine: Routine; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** The Line whose Target is being edited. */
  const [targeting, setTargeting] = useState<number | null>(null);
  /** The Line whose Cue is being edited. */
  const [cueing, setCueing] = useState<number | null>(null);
  /** The Line taking another Line's Target and Cue. */
  const [copying, setCopying] = useState<number | null>(null);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setOfferDrop(false);
    setCopied(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
      if (mode === 'destroy') setMode(null);
      if (e instanceof Refused && e.code === 'day_pinned') setOfferDrop(true);
      if (e instanceof Refused && ['lines_changed', 'not_found', 'day_on_rotation', 'line_not_in_routine'].includes(e.code)) {
        await onStale();
      }
    } finally {
      setBusy(false);
    }
  }

  const drop = () => void act(async () => onRotationChanged(await dropDay(day.id)));

  const onRename = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      onChanged(await renameDay(day.id, name));
      setMode(null);
    });
  };

  const onDuplicate = (target: number, copyName: string) =>
    act(async () => {
      const into = await duplicateDay(day.id, target, copyName);
      setMode(null);
      if (into.id === routine.id) onRotationChanged(into);
      else setCopied({ routine: into, name: into.days.at(-1)?.name ?? copyName });
    });

  const onDestroy = () =>
    act(async () => {
      const detail = await destroyDay(day.id);
      setMode(null);
      onRotationChanged(detail); // the Day is gone from it
    });

  const onAdd = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      onChanged(await addLine(day.id, exerciseName));
      setExerciseName('');
    });
  };

  /** Move a Line one place: it joins a Circuit it lands inside and leaves one it moves out of. */
  function move(index: number, by: -1 | 1) {
    const moved = moveLine(
      day.lines.map((l) => l.joined),
      index,
      by,
    );
    const ids = moved.order.map((i) => day.lines[i]!.id);
    void act(async () => onChanged(await reorderLines(day.id, ids, moved.joined)));
  }

  /** Join Line `index` and the next one in a Circuit, or split them apart. */
  function link(index: number, join: boolean) {
    const joined = day.lines.map((l, i) => (i === index + 1 ? join : l.joined));
    void act(async () =>
      onChanged(
        await reorderLines(
          day.id,
          day.lines.map((l) => l.id),
          joined,
        ),
      ),
    );
  }

  const places = circuitPlaces(day.lines.map((l) => l.joined));

  const count = day.lines.length === 1 ? '1 Line' : `${day.lines.length} Lines`;

  return (
    <li className="day">
      <div className="row">
        <button
          type="button"
          className="day-toggle"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={() => setOpen(!open)}
        >
          <span className="name">{day.name}</span>
          <span className="quiet">
            {count}
            {!onRotation && ' · off the rotation'}
          </span>
        </button>
      </div>
      {open && (
        <div id={`${id}-body`} className="day-body">
          {day.lines.length === 0 ? (
            <p className="quiet">No Lines yet.</p>
          ) : (
            <ol className="lines" aria-label={`Lines of ${day.name}`}>
              {day.lines.map((line, i) => {
                const label = `${line.exercise.name} (Line ${i + 1})`;
                const next = day.lines[i + 1];
                const place = places[i];
                const sources = copySources(routineDays, line.id);
                return (
                  <li key={line.id} className={place ? `line in-circuit circuit-${place}` : 'line'}>
                    <div className="line-main">
                      {place === 'start' && <span className="eyebrow circuit-tag">Circuit</span>}
                      <span className="name">
                        {line.exercise.name}
                        {line.exercise.retired && <span className="quiet"> · Retired</span>}
                      </span>
                      <button
                        type="button"
                        className="target-link"
                        aria-label={`${line.target ? 'Change' : 'Set'} the Target of ${label}`}
                        aria-expanded={targeting === line.id}
                        disabled={busy}
                        onClick={() => setTargeting(targeting === line.id ? null : line.id)}
                      >
                        {line.target ? `Target ${formatTarget(line.target)}` : 'Set a Target'}
                      </button>
                      <button
                        type="button"
                        className={line.cue ? 'cue-link cue' : 'cue-link'}
                        aria-label={`${line.cue ? 'Change' : 'Add'} the Cue of ${label}`}
                        aria-expanded={cueing === line.id}
                        disabled={busy}
                        onClick={() => setCueing(cueing === line.id ? null : line.id)}
                      >
                        {line.cue ?? 'Add a Cue'}
                      </button>
                      {sources.length > 0 && (
                        <button
                          type="button"
                          className="circuit-link"
                          aria-label={`Copy a Target and Cue onto ${label}`}
                          aria-expanded={copying === line.id}
                          disabled={busy}
                          onClick={() => setCopying(copying === line.id ? null : line.id)}
                        >
                          Copy from…
                        </button>
                      )}
                      {next && (
                        <button
                          type="button"
                          className="circuit-link"
                          aria-label={
                            next.joined
                              ? `Split ${label} from ${next.exercise.name} (Line ${i + 2})`
                              : `Join ${label} and ${next.exercise.name} (Line ${i + 2}) in a Circuit`
                          }
                          disabled={busy}
                          onClick={() => link(i, !next.joined)}
                        >
                          {next.joined ? 'Split from next' : 'Circuit with next'}
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move ${label} up`}
                      disabled={busy || i === 0}
                      onClick={() => move(i, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move ${label} down`}
                      disabled={busy || i === day.lines.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="icon danger"
                      aria-label={`Remove ${label}`}
                      disabled={busy}
                      onClick={() => void act(async () => onChanged(await removeLine(day.id, line.id)))}
                    >
                      ✕
                    </button>
                    {targeting === line.id && (
                      <TargetForm
                        line={line}
                        label={label}
                        busy={busy}
                        onSave={(target) =>
                          void act(async () => {
                            onChanged(await setTarget(day.id, line.id, target));
                            setTargeting(null);
                          })
                        }
                        onClear={() =>
                          void act(async () => {
                            onChanged(await clearTarget(day.id, line.id));
                            setTargeting(null);
                          })
                        }
                        onCancel={() => setTargeting(null)}
                      />
                    )}
                    {cueing === line.id && (
                      <CueForm
                        line={line}
                        label={label}
                        busy={busy}
                        onSave={(text) =>
                          void act(async () => {
                            onChanged(await setCue(day.id, line.id, text));
                            setCueing(null);
                          })
                        }
                        onClear={() =>
                          void act(async () => {
                            onChanged(await clearCue(day.id, line.id));
                            setCueing(null);
                          })
                        }
                        onCancel={() => setCueing(null)}
                      />
                    )}
                    {copying === line.id && (
                      <CopyFromForm
                        line={line}
                        label={label}
                        sources={sources}
                        busy={busy}
                        onCopy={(sourceId) =>
                          void act(async () => {
                            onChanged(await copyFrom(day.id, line.id, sourceId));
                            setCopying(null);
                          })
                        }
                        onCancel={() => setCopying(null)}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          <form onSubmit={onAdd}>
            <label htmlFor={`${id}-add`}>Add an Exercise</label>
            <div className="row">
              <input
                id={`${id}-add`}
                list="exercise-picks"
                value={exerciseName}
                onChange={(e) => setExerciseName(e.target.value)}
                autoComplete="off"
                placeholder={picks.length ? 'Pick or type a new name' : 'Type a name'}
              />
              <button type="submit" disabled={busy}>
                Add
              </button>
            </div>
          </form>
          {mode === 'rename' ? (
            <form onSubmit={onRename}>
              <label htmlFor={`${id}-name`}>Day name</label>
              <div className="row">
                <input
                  id={`${id}-name`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="off"
                  autoFocus
                />
                <button type="submit" disabled={busy}>
                  Rename
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setMode(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : mode === 'duplicate' ? (
            <DuplicateDay
              day={day}
              routine={routine}
              busy={busy}
              onDuplicate={(target, copyName) => void onDuplicate(target, copyName)}
              onCancel={() => {
                setMode(null);
                setError(null);
              }}
            />
          ) : (
            <div className="row actions">
              {onRotation ? (
                <button
                  type="button"
                  className="secondary"
                  aria-label={`Drop ${day.name} from the rotation`}
                  disabled={busy}
                  onClick={drop}
                >
                  Drop from rotation
                </button>
              ) : (
                <button
                  type="button"
                  className="secondary"
                  aria-label={`Put ${day.name} back on the rotation`}
                  disabled={busy}
                  onClick={() => void act(async () => onRotationChanged(await putBackDay(day.id)))}
                >
                  Put back
                </button>
              )}
              <button
                type="button"
                className="secondary"
                aria-label={`Rename ${day.name}`}
                onClick={() => {
                  setName(day.name);
                  setError(null);
                  setMode('rename');
                }}
              >
                Rename
              </button>
              <button
                type="button"
                className="secondary"
                aria-label={`Duplicate ${day.name} to…`}
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setCopied(null);
                  setMode('duplicate');
                }}
              >
                Duplicate to…
              </button>
              <button
                type="button"
                className="secondary danger"
                aria-label={`Destroy ${day.name}`}
                disabled={busy || mode === 'destroy'}
                onClick={() => {
                  setError(null);
                  setOfferDrop(false);
                  setMode('destroy');
                }}
              >
                Destroy
              </button>
            </div>
          )}
          {mode === 'destroy' && (
            <div className="confirm" role="group" aria-label={`Destroy ${day.name}`}>
              <p>
                Destroy “{day.name}” for good? Its Lines and Turns go with it; its Exercises stay in the library. This
                can’t be undone.
              </p>
              <div className="row actions">
                <button type="button" className="danger-solid" disabled={busy} onClick={() => void onDestroy()}>
                  Destroy for good
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setMode(null)}>
                  Keep it
                </button>
              </div>
            </div>
          )}
          {copied && (
            <p role="status">
              Copied to <Link to={`/routines/${copied.routine.id}`}>{copied.routine.name}</Link> as “{copied.name}”.
            </p>
          )}
          {error && (
            <div role="alert" className="refusal">
              <p>{error}</p>
              {offerDrop && onRotation && (
                <button
                  type="button"
                  className="secondary"
                  aria-label={`Drop ${day.name} from the rotation instead`}
                  disabled={busy}
                  onClick={drop}
                >
                  Drop from rotation instead
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

interface DuplicateDayProps {
  day: Day;
  routine: Routine;
  busy: boolean;
  onDuplicate: (routineId: number, name: string) => void;
  onCancel: () => void;
}

/**
 * "Duplicate to…" a Routine: this one or another. The copy needs a name unique there, so into this
 * Routine it starts as "‹Day› copy", and into another as the Day's own name.
 */
function DuplicateDay({ day, routine, busy, onDuplicate, onCancel }: DuplicateDayProps) {
  const id = useId();
  const { routines } = useRoutines();
  const nameFor = (target: number) => (target === routine.id ? `${day.name} copy` : day.name);
  const [target, setTarget] = useState(routine.id);
  const [name, setName] = useState(nameFor(routine.id));
  const targets = routines?.some((r) => r.id === routine.id) ? routines : [routine, ...(routines ?? [])];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    onDuplicate(target, name);
  };

  return (
    <form onSubmit={onSubmit}>
      <label htmlFor={`${id}-target`}>Into Routine</label>
      <select
        id={`${id}-target`}
        value={target}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (name === nameFor(target)) setName(nameFor(next)); // keep a name the owner typed
          setTarget(next);
        }}
      >
        {targets.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-copy`}>Name of the copy</label>
      <div className="row">
        <input id={`${id}-copy`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        <button type="submit" disabled={busy}>
          Duplicate
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface TargetFormProps {
  line: Line;
  label: string;
  busy: boolean;
  onSave: (target: Target) => void;
  onClear: () => void;
  onCancel: () => void;
}

/** A whole number typed in a field, or null when blank; NaN when it isn't one, which the API refuses. */
function wholeOrNull(typed: string): number | null {
  const t = typed.trim();
  return t === '' ? null : /^\d+$/.test(t) ? Number(t) : NaN;
}

/** A step as typed in the form. */
interface StepFields {
  sets: string;
  repsMin: string;
  repsMax: string;
  weight: string;
}

const EMPTY_STEP: StepFields = { sets: '', repsMin: '', repsMax: '', weight: '' };

function fieldsOf(step: Step): StepFields {
  return {
    sets: step.sets?.toString() ?? '',
    repsMin: String(step.reps_min),
    repsMax: step.reps_max !== step.reps_min ? String(step.reps_max) : '',
    weight: step.weight ?? '',
  };
}

/**
 * Edits a Line's Target, in one or more steps: each with Sets, Reps as one number or a range, and
 * Weight (optional). + Step adds one at the end, ✕ removes one. Every step but the last needs Sets;
 * the API checks the values, and its refusal names the step and the field.
 */
function TargetForm({ line, label, busy, onSave, onClear, onCancel }: TargetFormProps) {
  const id = useId();
  const t = line.target;
  const [steps, setSteps] = useState<StepFields[]>(t ? t.steps.map(fieldsOf) : [EMPTY_STEP]);
  /** The step (from 1) found with no Reps, or null. */
  const [missing, setMissing] = useState<number | null>(null);
  const several = steps.length > 1;

  const change = (index: number, key: keyof StepFields, value: string) =>
    setSteps(steps.map((step, i) => (i === index ? { ...step, [key]: value } : step)));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const gap = steps.findIndex((step) => wholeOrNull(step.repsMin) === null);
    setMissing(gap < 0 ? null : gap + 1);
    if (gap >= 0) return;
    onSave({
      steps: steps.map((step) => {
        const min = wholeOrNull(step.repsMin)!;
        return {
          sets: wholeOrNull(step.sets),
          reps_min: min,
          reps_max: wholeOrNull(step.repsMax) ?? min,
          weight: step.weight.trim() || null,
        };
      }),
    });
  };

  const field = (index: number, key: keyof StepFields, text: string, mode: 'numeric' | 'decimal') => (
    <div>
      <label htmlFor={`${id}-${index}-${key}`}>{text}</label>
      <input
        id={`${id}-${index}-${key}`}
        inputMode={mode}
        value={steps[index]![key]}
        onChange={(e) => change(index, key, e.target.value)}
        autoComplete="off"
      />
    </div>
  );

  return (
    <form className="target-form" aria-label={`Target of ${label}`} onSubmit={onSubmit}>
      {steps.map((_, i) => (
        <fieldset key={i} className="target-step" aria-label={several ? `Step ${i + 1}` : undefined}>
          {several && (
            <div className="row step-head">
              <span className="eyebrow">Step {i + 1}</span>
              <button
                type="button"
                className="icon danger"
                aria-label={`Remove step ${i + 1}`}
                disabled={busy}
                onClick={() => setSteps(steps.filter((__, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          )}
          <div className="target-fields">
            {field(i, 'sets', 'Sets', 'numeric')}
            {field(i, 'repsMin', 'Reps', 'numeric')}
            {field(i, 'repsMax', 'to', 'numeric')}
            {field(i, 'weight', 'Weight', 'decimal')}
          </div>
        </fieldset>
      ))}
      {missing !== null && (
        <p className="refusal" role="alert">
          {several ? `Step ${missing} needs Reps.` : 'A Target needs Reps.'}
        </p>
      )}
      <div className="row actions">
        <button type="submit" disabled={busy}>
          Save Target
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setSteps([...steps, EMPTY_STEP])}>
          + Step
        </button>
        {t && (
          <button type="button" className="secondary danger" disabled={busy} onClick={onClear}>
            Clear Target
          </button>
        )}
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The Cue editor of a Line: how to perform it, as free text. Blank clears it. */
function CueForm({
  line,
  label,
  busy,
  onSave,
  onClear,
  onCancel,
}: {
  line: Line;
  label: string;
  busy: boolean;
  onSave: (text: string) => void;
  onClear: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(line.cue ?? '');
  return (
    <form
      className="target-form"
      aria-label={`Cue of ${label}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSave(text);
      }}
    >
      <label htmlFor={`${id}-cue`}>Cue</label>
      <textarea
        id={`${id}-cue`}
        className="cue-text"
        rows={3}
        maxLength={1000}
        value={text}
        placeholder="How to perform it, e.g. 6–8 reps, rest 3s, 3–4 reps"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row actions">
        <button type="submit" disabled={busy}>
          Save Cue
        </button>
        {line.cue && (
          <button type="button" className="secondary danger" disabled={busy} onClick={onClear}>
            Clear Cue
          </button>
        )}
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The Routine's Days in rotation order (each at its first Turn), then those off the rotation. */
function inRotationOrder(detail: Detail): Day[] {
  const first = new Map<number, number>();
  detail.rotation.forEach((t, i) => {
    if (!first.has(t.day_id)) first.set(t.day_id, i);
  });
  const at = (d: Day) => first.get(d.id) ?? Infinity;
  return [...detail.days].sort((a, b) => at(a) - at(b));
}

/** A Line that has a Target or a Cue to copy, with where it is. */
interface Source {
  line: Line;
  /** Its place on its Day, from 1. */
  n: number;
}

/** The Lines a Line can copy from, by Day: every other Line of the Routine with a Target or a Cue. */
function copySources(days: Day[], lineId: number): { day: Day; lines: Source[] }[] {
  return days
    .map((day) => ({
      day,
      lines: day.lines
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(({ line }) => line.id !== lineId && (line.target !== null || line.cue !== null)),
    }))
    .filter((group) => group.lines.length > 0);
}

/** The start of a Cue, on one line, for a picker. */
function cueStart(cue: string): string {
  const flat = cue.replace(/\s+/g, ' ');
  return flat.length > 40 ? `${flat.slice(0, 40).trimEnd()}…` : flat;
}

function describe({ line, n }: Source): string {
  const parts = [`${line.exercise.name} (Line ${n})`];
  if (line.target) parts.push(formatTarget(line.target));
  if (line.cue) parts.push(`“${cueStart(line.cue)}”`);
  return parts.join(' · ');
}

/**
 * "Copy from…": pick another Line of the Routine, by Day, and copy its Target and Cue onto this
 * Line. Replacing a Target or Cue this Line already has asks first.
 */
function CopyFromForm({
  line,
  label,
  sources,
  busy,
  onCopy,
  onCancel,
}: {
  line: Line;
  label: string;
  sources: { day: Day; lines: Source[] }[];
  busy: boolean;
  onCopy: (sourceLineId: number) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [picked, setPicked] = useState('');
  const [confirming, setConfirming] = useState(false);
  const source = sources.flatMap((g) => g.lines).find((s) => String(s.line.id) === picked);
  const has = [line.target && 'Target', line.cue && 'Cue'].filter(Boolean).join(' and ');
  return (
    <form
      className="target-form"
      aria-label={`Copy onto ${label}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!source) return;
        if (has && !confirming) setConfirming(true);
        else onCopy(source.line.id);
      }}
    >
      <label htmlFor={`${id}-from`}>Copy the Target and Cue of</label>
      <select
        id={`${id}-from`}
        value={picked}
        disabled={confirming}
        onChange={(e) => setPicked(e.target.value)}
      >
        <option value="">Pick a Line</option>
        {sources.map(({ day, lines }) => (
          <optgroup key={day.id} label={day.name}>
            {lines.map((s) => (
              <option key={s.line.id} value={s.line.id}>
                {describe(s)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {confirming && source ? (
        <div className="confirm" role="group" aria-label={`Replace the ${has} of ${label}`}>
          <p>
            Replace the {has} of {label} with those of {source.line.exercise.name} (Line {source.n})?
          </p>
          <div className="row actions">
            <button type="submit" disabled={busy}>
              Replace
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              Keep mine
            </button>
          </div>
        </div>
      ) : (
        <div className="row actions">
          <button type="submit" disabled={busy || !source}>
            Copy
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </form>
  );
}
