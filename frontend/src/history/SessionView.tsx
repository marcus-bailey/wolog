import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { messageOf } from '../api';
import { ago, localToday, shownDate } from '../dates';
import { getSessionOn, type Session } from '../sessions/api';
import { circuitPlaces } from '../circuits';
import { formatTarget } from '../targets';

/**
 * A past Session, read-only (spec §4.9, §5; HST-2), opened from History: its date, Day and Routine
 * (current names), then each Line in order with its Target, its Cue and its Sets as Weight × Reps,
 * Warmups marked and Notes in full. A Circuit's Lines are bracketed together. Edit opens it in the
 * logger.
 */
export function SessionView() {
  const { date = '' } = useParams();
  const [today] = useState(localToday);
  /** undefined while loading; null when the date has no Session. */
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    getSessionOn(date).then(
      (found) => current && setSession(found),
      (e: unknown) => current && setError(messageOf(e)),
    );
    return () => {
      current = false;
    };
  }, [date]);

  const back = (
    <p>
      <Link to="/history">← History</Link>
    </p>
  );

  if (error || session === undefined) {
    return (
      <main className="screen">
        {back}
        {error ? (
          <p role="alert" className="refusal">
            {error}
          </p>
        ) : (
          <p className="quiet">Loading…</p>
        )}
      </main>
    );
  }

  if (session === null) {
    return (
      <main className="screen">
        {back}
        <p>There is no Session on {shownDate(date, today)}.</p>
      </main>
    );
  }

  const places = circuitPlaces(session.lines.map((l) => l.joined));

  return (
    <main className="screen session-view">
      {back}
      <h1>{session.day.name}</h1>
      <p className="session-meta">
        <span>{shownDate(session.date, today)}</span>
        <span className="quiet"> · {ago(session.date, today)}</span>
        <br />
        <span className="quiet">{session.routine.name}</span>
      </p>
      <p>
        <Link className="button" to={`/?on=${session.date}`}>
          Edit
        </Link>
      </p>
      <ol className="session-lines" aria-label="Lines">
        {session.lines.map((line, i) => (
          <li key={line.id} className={places[i] ? `in-circuit circuit-${places[i]}` : undefined}>
            {places[i] === 'start' && <p className="eyebrow circuit-tag">Circuit</p>}
            <h2>{line.exercise.name}</h2>
            {line.target && <p className="quiet target">Target {formatTarget(line.target)}</p>}
            {line.cue && <p className="cue">{line.cue}</p>}
            {line.sets.length === 0 ? (
              <p className="quiet">No Sets</p>
            ) : (
              <ol className="session-sets" aria-label={`Sets of ${line.exercise.name}`}>
                {line.sets.map((s) => (
                  <li key={s.id} className={s.warmup ? 'warmup' : undefined}>
                    <span className="set-values">
                      {s.weight} × {s.reps}
                    </span>
                    {s.warmup && <span className="quiet"> Warmup</span>}
                    {s.note && <p className="set-note">{s.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
