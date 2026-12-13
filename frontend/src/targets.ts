/**
 * A Target: an optional plan on a Line of its Working Sets, in one or more steps. Each step has Sets,
 * Reps (a minimum and a maximum, equal for one number) and Weight (lb, as typed). Every step but the
 * last has a Sets count. A Day Line's Target is copied onto the Session Line at the Snapshot.
 */
export interface Target {
  steps: Step[];
}

export interface Step {
  sets: number | null;
  reps_min: number;
  reps_max: number;
  weight: string | null;
}

function isWhole(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

function isStep(v: unknown): v is Step {
  if (typeof v !== 'object' || v === null) return false;
  const t = v as Record<string, unknown>;
  return (
    (t.sets === null || isWhole(t.sets)) &&
    isWhole(t.reps_min) &&
    isWhole(t.reps_max) &&
    (t.weight === null || typeof t.weight === 'string')
  );
}

export function isTarget(v: unknown): v is Target {
  if (typeof v !== 'object' || v === null) return false;
  const steps = (v as Record<string, unknown>).steps;
  return Array.isArray(steps) && steps.length > 0 && steps.every(isStep);
}

/** A Line's `target` as sent: null, or absent from an older answer, means none. */
export function targetOf(v: unknown): Target | null | false {
  if (v === undefined || v === null) return null;
  return isTarget(v) ? { steps: v.steps.map((s) => ({ ...s })) } : false;
}

/** One step as the owner reads it: `3 × 8–10 @ 135`, `8–10 @ 135`, `3 × 8`, `8`. */
export function formatStep(t: Step): string {
  const reps = t.reps_min === t.reps_max ? `${t.reps_min}` : `${t.reps_min}–${t.reps_max}`;
  return `${t.sets === null ? '' : `${t.sets} × `}${reps}${t.weight === null ? '' : ` @ ${t.weight}`}`;
}

/** The whole Target: its steps joined, `2 × 12 @ 30, 1 × 6–8 @ 50`. */
export function formatTarget(t: Target): string {
  return t.steps.map(formatStep).join(', ');
}

/** How many Working Sets the Target plans in all; null when its last step has no Sets count. */
export function totalSets(t: Target): number | null {
  let total = 0;
  for (const step of t.steps) {
    if (step.sets === null) return null;
    total += step.sets;
  }
  return total;
}

/**
 * The step Working Set number `working` (counting from 0, Warmups not counted) is in, and whether it
 * is that step's first Set. Sets past the plan stay in the last step.
 */
export function stepOf(t: Target, working: number): { index: number; first: boolean } {
  let start = 0;
  for (let i = 0; i < t.steps.length - 1; i++) {
    const end = start + (t.steps[i]!.sets ?? 0);
    if (working < end) return { index: i, first: working === start };
    start = end;
  }
  return { index: t.steps.length - 1, first: working === start };
}
