/**
 * A Target: an optional plan on a Line of Sets, Reps (a minimum and a maximum, equal for one number)
 * and Weight (lb, as typed). A Day Line's Target is copied onto the Session Line at the Snapshot.
 */
export interface Target {
  sets: number | null;
  reps_min: number;
  reps_max: number;
  weight: string | null;
}

function isWhole(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

export function isTarget(v: unknown): v is Target {
  if (typeof v !== 'object' || v === null) return false;
  const t = v as Record<string, unknown>;
  return (
    (t.sets === null || isWhole(t.sets)) &&
    isWhole(t.reps_min) &&
    isWhole(t.reps_max) &&
    (t.weight === null || typeof t.weight === 'string')
  );
}

/** A Line's `target` as sent: null, or absent from an older answer, means none. */
export function targetOf(v: unknown): Target | null | false {
  if (v === undefined || v === null) return null;
  return isTarget(v) ? v : false;
}

/** As the owner reads it: `3 × 8–10 @ 135`, `8–10 @ 135`, `3 × 8`, `8`. */
export function formatTarget(t: Target): string {
  const reps = t.reps_min === t.reps_max ? `${t.reps_min}` : `${t.reps_min}–${t.reps_max}`;
  return `${t.sets === null ? '' : `${t.sets} × `}${reps}${t.weight === null ? '' : ` @ ${t.weight}`}`;
}
