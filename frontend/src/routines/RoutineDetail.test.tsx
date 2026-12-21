import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { RoutineDetail } from './RoutineDetail';
import { RoutinesProvider } from './RoutinesContext';
import type { Exercise } from '../exercises/api';
import type { Day as ApiDay, Line, Turn } from './api';

/** A Day as the fake keeps it: a Line's Target, Circuit and Cue may be left out, meaning none. */
type Day = Omit<ApiDay, 'lines'> & {
  lines: (Omit<Line, 'target' | 'joined' | 'cue'> & Partial<Pick<Line, 'target' | 'joined' | 'cue'>>)[];
};

afterEach(() => vi.unstubAllGlobals());

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ');

/** The Day routes of the API, in memory, with its rules for names and Lines. */
function fakeApi(exercises: Exercise[] = [], days: Day[] = [], rotation?: Turn[]) {
  let nextId = 100;
  const state = {
    days: structuredClone(days),
    exercises: structuredClone(exercises),
    rotation: rotation ?? days.map((d) => ({ id: d.id + 1000, day_id: d.id })),
    /** The next Turn; none unless a test sets it. */
    next: undefined as number | undefined,
    /** Every Routine; this one (PPL) is 1. */
    routines: [
      { id: 1, name: 'PPL', engaged: true },
      { id: 2, name: 'Upper Lower', engaged: false },
    ],
    /** Days a Session or Skip points at. */
    pinned: new Set<number>(),
    /** Whether a Session or Skip points at this Routine. */
    routinePinned: false,
  };
  const detail = () => ({
    id: 1,
    name: 'PPL',
    engaged: true,
    days: state.days,
    rotation: state.rotation,
    next_turn_id: state.next ?? null,
  });
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace('/wolog/api/', '');
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
    if (method === 'GET' && path === 'routines/1') {
      return json(200, detail());
    }
    if (method === 'GET' && path === 'routines') return json(200, state.routines);
    const copied = /^routines\/(\d+)$/.exec(path);
    const copy = copied && Number(copied[1]) > 2 && state.routines.find((r) => r.id === Number(copied[1]));
    if (method === 'GET' && copy) return json(200, { ...detail(), ...copy });
    if (method === 'POST' && path === 'routines/1/duplicate') {
      const name = norm(body.name as string);
      const other = state.routines.find((r) => r.name.toLowerCase() === name.toLowerCase());
      if (other) return json(409, { code: 'name_taken', message: `There is already a Routine called “${other.name}”.` });
      const copy = { id: nextId++, name, engaged: false };
      state.routines.push(copy);
      return json(201, { ...detail(), ...copy, next_turn_id: null });
    }
    if (method === 'DELETE' && path === 'routines/1') {
      if (state.routinePinned) {
        return json(409, { code: 'routine_pinned', message: '“PPL” can’t be destroyed: 1 Session points at it or its Days.' });
      }
      state.routines = state.routines.filter((r) => r.id !== 1);
      return new Response(null, { status: 204 });
    }
    const dup = /^days\/(\d+)\/duplicate$/.exec(path);
    if (dup && method === 'POST') {
      const source = state.days.find((d) => d.id === Number(dup[1]))!;
      const name = norm(body.name as string);
      if (body.routine_id !== 1) return json(201, { id: body.routine_id, name: 'Upper Lower', engaged: false, days: [], rotation: [], next_turn_id: null });
      const other = state.days.find((d) => d.name.toLowerCase() === name.toLowerCase());
      if (other) return json(409, { code: 'name_taken', message: `There is already a Day called “${other.name}” in “PPL”.` });
      const copy = { id: nextId++, name, lines: source.lines.map((l) => ({ id: nextId++, exercise: l.exercise })) };
      state.days.push(copy);
      state.rotation.push({ id: nextId++, day_id: copy.id });
      return json(201, detail());
    }
    const destroy = /^days\/(\d+)$/.exec(path);
    if (destroy && method === 'DELETE') {
      const dayId = Number(destroy[1]);
      const name = state.days.find((d) => d.id === dayId)?.name;
      if (state.pinned.has(dayId)) {
        return json(409, {
          code: 'day_pinned',
          message: `“${name}” can’t be destroyed: 1 Session points at it. Drop it from the rotation instead; it stays in the Routine with its Lines.`,
        });
      }
      state.days = state.days.filter((d) => d.id !== dayId);
      state.rotation = state.rotation.filter((t) => t.day_id !== dayId);
      return json(200, detail());
    }
    if (path === 'routines/1/turns' && method === 'POST') {
      state.rotation.push({ id: nextId++, day_id: body.day_id as number });
      return json(200, detail());
    }
    if (path === 'routines/1/turns' && method === 'PUT') {
      const ids = body.turn_ids as number[];
      state.rotation = ids.map((id) => state.rotation.find((t) => t.id === id)!);
      return json(200, detail());
    }
    const turn = /^routines\/1\/turns\/(\d+)$/.exec(path);
    if (turn && method === 'DELETE') {
      state.rotation = state.rotation.filter((t) => t.id !== Number(turn[1]));
      return json(200, detail());
    }
    const onDay = /^days\/(\d+)\/(drop|put-back)$/.exec(path);
    if (onDay) {
      const dayId = Number(onDay[1]);
      if (onDay[2] === 'drop') state.rotation = state.rotation.filter((t) => t.day_id !== dayId);
      else state.rotation.push({ id: nextId++, day_id: dayId });
      return json(200, detail());
    }
    if (method === 'GET' && path === 'exercises?retired=false') return json(200, state.exercises.filter((e) => !e.retired));
    if (method === 'POST' && path === 'routines/1/days') {
      const name = norm(body.name as string);
      const other = state.days.find((d) => d.name.toLowerCase() === name.toLowerCase());
      if (other) return json(409, { code: 'name_taken', message: `There is already a Day called “${other.name}” in this Routine.` });
      const day = { id: nextId++, name, lines: [] };
      state.days.push(day);
      state.rotation.push({ id: nextId++, day_id: day.id });
      return json(201, day);
    }
    const copyFrom = /^days\/(\d+)\/lines\/(\d+)\/copy-from$/.exec(path);
    if (copyFrom && method === 'PUT') {
      const day = state.days.find((d) => d.id === Number(copyFrom[1]))!;
      const line = day.lines.find((l) => l.id === Number(copyFrom[2]))!;
      const source = state.days.flatMap((d) => d.lines).find((l) => l.id === body.line_id)!;
      line.target = source.target ? structuredClone(source.target) : null;
      line.cue = source.cue ?? null;
      return json(200, day);
    }
    const cued = /^days\/(\d+)\/lines\/(\d+)\/cue$/.exec(path);
    if (cued) {
      const day = state.days.find((d) => d.id === Number(cued[1]))!;
      const line = day.lines.find((l) => l.id === Number(cued[2]))!;
      const text = method === 'DELETE' ? '' : (body.text as string).trim();
      if (text.length > 1000) return json(422, { code: 'cue_too_long', message: 'A Cue can be at most 1000 characters.' });
      line.cue = text || null;
      return json(200, day);
    }
    const targeted = /^days\/(\d+)\/lines\/(\d+)\/target$/.exec(path);
    if (targeted) {
      const day = state.days.find((d) => d.id === Number(targeted[1]))!;
      const line = day.lines.find((l) => l.id === Number(targeted[2]))!;
      if (method === 'DELETE') line.target = null;
      else {
        const steps = (body as unknown as NonNullable<Line['target']>).steps;
        const bad = steps.findIndex((step) => step.reps_max < step.reps_min);
        if (bad >= 0) {
          const where = steps.length > 1 ? `Step ${bad + 1}: ` : '';
          return json(422, { code: 'reps_invalid', message: `${where}The most Reps can’t be fewer than the fewest, like 8–10.` });
        }
        line.target = { steps };
      }
      return json(200, day);
    }
    const m = /^days\/(\d+)(\/lines)?(?:\/(\d+))?$/.exec(path);
    const day = m && state.days.find((d) => d.id === Number(m[1]));
    if (!day) return json(404, { code: 'not_found', message: 'That Day no longer exists.' });
    if (method === 'PATCH') {
      day.name = norm(body.name as string);
      return json(200, day);
    }
    if (method === 'POST') {
      const name = norm(body.name as string);
      let exercise = state.exercises.find((e) => e.name.toLowerCase() === name.toLowerCase());
      if (exercise?.retired) {
        return json(409, { code: 'name_retired', message: `“${exercise.name}” is a Retired Exercise. Un-retire it to use it again.` });
      }
      if (!exercise) {
        exercise = { id: nextId++, name, retired: false };
        state.exercises.push(exercise);
      }
      day.lines.push({ id: nextId++, exercise });
      return json(201, day);
    }
    if (method === 'PUT') {
      const ids = body.line_ids as number[];
      const joined = body.joined as boolean[] | undefined;
      day.lines = ids.map((id, i) => ({ ...day.lines.find((l) => l.id === id)!, ...(joined ? { joined: joined[i] } : {}) }));
      return json(200, day);
    }
    if (method === 'DELETE') {
      day.lines = day.lines.filter((l) => l.id !== Number(m[3]));
      return json(200, day);
    }
    return json(405, {});
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, state };
}

function renderDetail() {
  render(
    <MemoryRouter initialEntries={['/routines/1']}>
      <RoutinesProvider>
        <Routes>
          <Route path="/routines" element={<h1>All Routines</h1>} />
          <Route path="/routines/:routineId" element={<RoutineDetail />} />
        </Routes>
      </RoutinesProvider>
    </MemoryRouter>,
  );
}

const bench = { id: 1, name: 'Bench Press', retired: false };
const fly = { id: 2, name: 'Fly', retired: false };
const squat = { id: 3, name: 'Squat', retired: true };

function lineNames(dayName: string) {
  return within(screen.getByRole('list', { name: `Lines of ${dayName}` }))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('.name')?.textContent);
}

async function expand(dayName: string) {
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${dayName}`) }));
}

it('creates Days at the bottom, each starting with no Lines', async () => {
  const { fetch } = fakeApi();
  renderDetail();

  expect(await screen.findByText('No Days yet. Create the first one below.')).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('New Day'), 'Push');
  await userEvent.click(screen.getByRole('button', { name: 'Create Day' }));
  await userEvent.type(screen.getByLabelText('New Day'), 'Pull');
  await userEvent.click(screen.getByRole('button', { name: 'Create Day' }));

  const days = await screen.findByRole('list', { name: 'Days' });
  await within(days).findByText('Pull');
  expect(within(days).getAllByRole('button').map((b) => b.textContent)).toEqual(['Push0 Lines', 'Pull0 Lines']);
  expect(screen.getByLabelText('New Day')).toHaveValue('');
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/routines/1/days',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Push' }) }),
  );
});

it('shows a Day name collision', async () => {
  fakeApi([], [{ id: 10, name: 'Push', lines: [] }]);
  renderDetail();
  await screen.findByRole('button', { name: /^Push/ });

  await userEvent.type(screen.getByLabelText('New Day'), 'push');
  await userEvent.click(screen.getByRole('button', { name: 'Create Day' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('There is already a Day called “Push” in this Routine.');
  expect(screen.getByLabelText('New Day')).toHaveValue('push');
});

it('adds Lines by name: attaching a live Exercise, creating a new one, and repeating one', async () => {
  const { fetch, state } = fakeApi([bench, squat], [{ id: 10, name: 'Push', lines: [] }]);
  renderDetail();
  await expand('Push');

  const input = screen.getByLabelText('Add an Exercise');
  await userEvent.type(input, 'bench press');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByRole('list', { name: 'Lines of Push' })).toBeInTheDocument();
  expect(input).toHaveValue('');

  await userEvent.type(input, 'Dip');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  await userEvent.type(input, 'Bench Press');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  await screen.findByRole('button', { name: 'Remove Bench Press (Line 3)' });
  expect(lineNames('Push')).toEqual(['Bench Press', 'Dip', 'Bench Press']);
  expect(state.exercises.map((e) => e.name)).toEqual(['Bench Press', 'Squat', 'Dip']);
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/days/10/lines',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'Dip' }) }),
  );
});

it('the picker offers live Exercises only, including ones just created on a Line', async () => {
  fakeApi([bench, squat], [{ id: 10, name: 'Push', lines: [] }]);
  renderDetail();
  await expand('Push');

  const options = () => Array.from(document.querySelectorAll('#exercise-picks option')).map((o) => o.getAttribute('value'));
  expect(screen.getByLabelText('Add an Exercise')).toHaveAttribute('list', 'exercise-picks');
  expect(options()).toEqual(['Bench Press']);

  await userEvent.type(screen.getByLabelText('Add an Exercise'), 'Dip');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  await screen.findByRole('list', { name: 'Lines of Push' });
  expect(options()).toEqual(['Bench Press', 'Dip']);
});

it('refuses a Retired Exercise’s name, pointing to it', async () => {
  fakeApi([squat], [{ id: 10, name: 'Legs', lines: [] }]);
  renderDetail();
  await expand('Legs');

  await userEvent.type(screen.getByLabelText('Add an Exercise'), 'squat');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('“Squat” is a Retired Exercise. Un-retire it to use it again.');
  expect(screen.getByLabelText('Add an Exercise')).toHaveValue('squat');
});

it('marks a Line whose Exercise was Retired later; the Line stays', async () => {
  fakeApi([], [{ id: 10, name: 'Legs', lines: [{ id: 20, exercise: squat }] }]);
  renderDetail();
  await expand('Legs');
  expect(lineNames('Legs')).toEqual(['Squat · Retired']);
});

it('reorders Lines with ↑ / ↓ and removes them with ✕', async () => {
  const { fetch } = fakeApi(
    [],
    [
      {
        id: 10,
        name: 'Push',
        lines: [
          { id: 20, exercise: bench },
          { id: 21, exercise: fly },
          { id: 22, exercise: bench },
        ],
      },
    ],
  );
  renderDetail();
  await expand('Push');

  expect(screen.getByRole('button', { name: 'Move Bench Press (Line 1) up' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Move Bench Press (Line 3) down' })).toBeDisabled();

  await userEvent.click(screen.getByRole('button', { name: 'Move Fly (Line 2) up' }));
  await screen.findByRole('button', { name: 'Move Fly (Line 1) down' });
  expect(lineNames('Push')).toEqual(['Fly', 'Bench Press', 'Bench Press']);
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/lines',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ line_ids: [21, 20, 22], joined: [false, false, false] }) }),
  );

  await userEvent.click(screen.getByRole('button', { name: 'Move Fly (Line 1) down' }));
  await screen.findByRole('button', { name: 'Move Fly (Line 2) down' });
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/lines',
    expect.objectContaining({ body: JSON.stringify({ line_ids: [20, 21, 22], joined: [false, false, false] }) }),
  );

  await userEvent.click(screen.getByRole('button', { name: 'Remove Bench Press (Line 3)' }));
  await screen.findByText('2 Lines');
  expect(lineNames('Push')).toEqual(['Bench Press', 'Fly']);
  expect(fetch).toHaveBeenLastCalledWith('/wolog/api/days/10/lines/22', expect.objectContaining({ method: 'DELETE' }));
});

it('renames a Day', async () => {
  const { fetch } = fakeApi([], [{ id: 10, name: 'Push', lines: [] }]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Rename Push' }));
  const input = screen.getByLabelText('Day name');
  await userEvent.clear(input);
  await userEvent.type(input, 'Push A');
  await userEvent.click(screen.getByRole('button', { name: 'Rename' }));

  expect(await screen.findByRole('button', { name: /^Push A/ })).toBeInTheDocument();
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10',
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ name: 'Push A' }) }),
  );
});

it('reloads the Routine when the Day’s Lines changed elsewhere', async () => {
  const { fetch, state } = fakeApi([], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }, { id: 21, exercise: fly }] }]);
  renderDetail();
  await expand('Push');
  state.days[0]?.lines.push({ id: 23, exercise: fly });
  fetch.mockResolvedValueOnce(
    json(409, { code: 'lines_changed', message: 'The Day’s Lines changed since you loaded them. Reload and try again.' }),
  );

  await userEvent.click(screen.getByRole('button', { name: 'Move Fly (Line 2) up' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The Day’s Lines changed since you loaded them.');
  await screen.findByText('3 Lines');
});

it('says when the Routine no longer exists', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json(404, { code: 'not_found', message: 'That Routine no longer exists.' })),
  );
  renderDetail();
  expect(await screen.findByRole('alert')).toHaveTextContent('That Routine no longer exists.');
});

// The rotation (DAY-3)

const push = { id: 10, name: 'Push', lines: [] };
const pull = { id: 11, name: 'Pull', lines: [] };
const legs = { id: 12, name: 'Legs', lines: [] };

function rotationNames() {
  return within(screen.getByRole('list', { name: 'Rotation' }))
    .getAllByRole('listitem')
    .map((li) => `${li.querySelector('.position')?.textContent} ${li.querySelector('.name')?.textContent}`);
}

it('shows the rotation as numbered Turns naming their Days', async () => {
  fakeApi([], [push, pull, legs], [
    { id: 1, day_id: 10 },
    { id: 2, day_id: 11 },
    { id: 3, day_id: 10 },
    { id: 4, day_id: 12 },
  ]);
  renderDetail();
  await screen.findByRole('list', { name: 'Rotation' });
  expect(rotationNames()).toEqual(['1 Push', '2 Pull', '3 Push', '4 Legs']);
});

it('a new Day appears at the end of the rotation', async () => {
  fakeApi([], [push]);
  renderDetail();
  await screen.findByRole('list', { name: 'Rotation' });
  await userEvent.type(screen.getByLabelText('New Day'), 'Pull');
  await userEvent.click(screen.getByRole('button', { name: 'Create Day' }));
  await screen.findByText('2');
  expect(rotationNames()).toEqual(['1 Push', '2 Pull']);
});

it('adds a Turn for a Day at the end, repeats allowed', async () => {
  const { fetch } = fakeApi([], [push, pull]);
  renderDetail();
  await screen.findByRole('list', { name: 'Rotation' });
  expect(screen.getByRole('button', { name: 'Add Turn' })).toBeDisabled();

  await userEvent.selectOptions(screen.getByLabelText('Add a Turn for…'), 'Push');
  await userEvent.click(screen.getByRole('button', { name: 'Add Turn' }));
  await screen.findByText('3');
  expect(rotationNames()).toEqual(['1 Push', '2 Pull', '3 Push']);
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/routines/1/turns',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ day_id: 10 }) }),
  );
});

it('reorders Turns with ↑ / ↓, keeping their identity, and removes one with ✕', async () => {
  const { fetch } = fakeApi([], [push, pull, legs]);
  renderDetail();
  await screen.findByRole('list', { name: 'Rotation' });
  expect(screen.getByRole('button', { name: 'Move Turn 1, Push up' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Move Turn 3, Legs down' })).toBeDisabled();

  await userEvent.click(screen.getByRole('button', { name: 'Move Turn 3, Legs up' }));
  await screen.findByRole('button', { name: 'Move Turn 2, Legs up' });
  expect(rotationNames()).toEqual(['1 Push', '2 Legs', '3 Pull']);
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/routines/1/turns',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ turn_ids: [1010, 1012, 1011] }) }),
  );

  await userEvent.click(screen.getByRole('button', { name: 'Remove Turn 1, Push' }));
  await screen.findByRole('button', { name: 'Remove Turn 1, Legs' });
  expect(rotationNames()).toEqual(['1 Legs', '2 Pull']);
  expect(fetch).toHaveBeenLastCalledWith('/wolog/api/routines/1/turns/1010', expect.objectContaining({ method: 'DELETE' }));
});

it('the rotation may be empty', async () => {
  fakeApi([], [push], []);
  renderDetail();
  expect(await screen.findByText('Nothing is on the rotation. Add a Turn for a Day below.')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Rotation' })).not.toBeInTheDocument();
});

it('Drop takes a Day off the rotation and Put back adds one Turn at the end', async () => {
  const { fetch } = fakeApi([], [push, pull], [
    { id: 1, day_id: 10 },
    { id: 2, day_id: 11 },
    { id: 3, day_id: 10 },
  ]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Drop Push from the rotation' }));
  await screen.findByRole('button', { name: 'Put Push back on the rotation' });
  expect(rotationNames()).toEqual(['1 Pull']);
  expect(screen.getByRole('button', { name: /^Push/ })).toHaveTextContent('off the rotation');
  expect(fetch).toHaveBeenLastCalledWith('/wolog/api/days/10/drop', expect.objectContaining({ method: 'POST' }));

  await userEvent.click(screen.getByRole('button', { name: 'Put Push back on the rotation' }));
  await screen.findByRole('button', { name: 'Drop Push from the rotation' });
  expect(rotationNames()).toEqual(['1 Pull', '2 Push']);
  expect(screen.getByRole('button', { name: /^Push/ })).not.toHaveTextContent('off the rotation');
  expect(fetch).toHaveBeenLastCalledWith('/wolog/api/days/10/put-back', expect.objectContaining({ method: 'POST' }));
});

it('reloads the Routine when the rotation changed elsewhere', async () => {
  const { fetch, state } = fakeApi([], [push, pull]);
  renderDetail();
  await screen.findByRole('list', { name: 'Rotation' });
  state.rotation.push({ id: 99, day_id: 10 });
  fetch.mockResolvedValueOnce(
    json(409, { code: 'rotation_changed', message: 'The rotation changed since you loaded it. Reload and try again.' }),
  );

  await userEvent.click(screen.getByRole('button', { name: 'Move Turn 2, Pull up' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The rotation changed since you loaded it.');
  await screen.findByRole('button', { name: 'Remove Turn 3, Push' });
});

it('marks the next Turn', async () => {
  const { state } = fakeApi([], [push, pull, legs]);
  state.next = 1011;
  renderDetail();
  await screen.findByRole('list', { name: 'Rotation' });
  expect(rotationNames()).toEqual(['1 Push', '2 Pull · next', '3 Legs']);
});

// Duplicate and Destroy a Day (DAY-1 destroy, DAY-4)

const pushed = { id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }, { id: 21, exercise: fly }] };

it('duplicates a Day into this Routine: same Exercises, a new name, one Turn at the end', async () => {
  const { fetch } = fakeApi([], [pushed, pull]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Duplicate Push to…' }));
  expect(screen.getByLabelText('Into Routine')).toHaveValue('1');
  const name = screen.getByLabelText('Name of the copy');
  expect(name).toHaveValue('Push copy');
  await userEvent.clear(name);
  await userEvent.type(name, 'Push heavy');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

  await screen.findByRole('button', { name: /^Push heavy/ });
  expect(rotationNames()).toEqual(['1 Push', '2 Pull', '3 Push heavy']);
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/duplicate',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ routine_id: 1, name: 'Push heavy' }) }),
  );
  expect(screen.queryByLabelText('Name of the copy')).not.toBeInTheDocument();
});

it('duplicates a Day into another Routine, keeping its name, and says where it went', async () => {
  const { fetch } = fakeApi([], [pushed]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Duplicate Push to…' }));
  await userEvent.selectOptions(screen.getByLabelText('Into Routine'), 'Upper Lower');
  expect(screen.getByLabelText('Name of the copy')).toHaveValue('Push');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

  expect(await screen.findByRole('status')).toHaveTextContent('Copied to Upper Lower as “Push”.');
  expect(screen.getByRole('link', { name: 'Upper Lower' })).toHaveAttribute('href', '/routines/2');
  expect(rotationNames()).toEqual(['1 Push']);
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/duplicate',
    expect.objectContaining({ body: JSON.stringify({ routine_id: 2, name: 'Push' }) }),
  );
});

it('shows a duplicate Day’s name collision and keeps the form', async () => {
  fakeApi([], [pushed, pull]);
  renderDetail();
  await expand('Push');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate Push to…' }));
  await userEvent.clear(screen.getByLabelText('Name of the copy'));
  await userEvent.type(screen.getByLabelText('Name of the copy'), 'pull');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('There is already a Day called “Pull” in “PPL”.');
  expect(screen.getByLabelText('Name of the copy')).toHaveValue('pull');
});

it('destroys a Day nothing pins after confirming; its Turns go with it', async () => {
  const { fetch } = fakeApi([], [pushed, pull]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Destroy Push' }));
  const confirm = screen.getByRole('group', { name: 'Destroy Push' });
  expect(confirm).toHaveTextContent('Its Lines and Turns go with it; its Exercises stay in the library.');
  await userEvent.click(within(confirm).getByRole('button', { name: 'Keep it' }));
  expect(screen.queryByRole('group', { name: 'Destroy Push' })).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalledWith('/wolog/api/days/10', expect.objectContaining({ method: 'DELETE' }));

  await userEvent.click(screen.getByRole('button', { name: 'Destroy Push' }));
  await userEvent.click(screen.getByRole('button', { name: 'Destroy for good' }));
  await waitForGone('Push');
  expect(rotationNames()).toEqual(['1 Pull']);
  expect(fetch).toHaveBeenLastCalledWith('/wolog/api/days/10', expect.objectContaining({ method: 'DELETE' }));
});

it('a pinned Day’s refusal says why and offers Drop', async () => {
  const { state } = fakeApi([], [pushed, pull]);
  state.pinned.add(10);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Destroy Push' }));
  await userEvent.click(screen.getByRole('button', { name: 'Destroy for good' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('“Push” can’t be destroyed: 1 Session points at it.');
  expect(screen.queryByRole('group', { name: 'Destroy Push' })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Drop Push from the rotation instead' }));
  await screen.findByRole('button', { name: 'Put Push back on the rotation' });
  expect(rotationNames()).toEqual(['1 Pull']);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

// Duplicate and Destroy the Routine (RTN-3, RTN-4)

it('duplicates the Routine under a new name and opens the copy', async () => {
  const { fetch } = fakeApi([], [pushed]);
  renderDetail();
  await screen.findByRole('heading', { name: /^PPL/ });

  await userEvent.click(screen.getByRole('button', { name: 'Duplicate PPL' }));
  const name = screen.getByLabelText('Name of the new Routine');
  expect(name).toHaveValue('PPL copy');
  await userEvent.clear(name);
  await userEvent.type(name, 'upper lower');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('There is already a Routine called “Upper Lower”.');

  await userEvent.clear(name);
  await userEvent.type(name, 'PPL block 2');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/routines/1/duplicate',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ name: 'PPL block 2' }) }),
  );
  expect(await screen.findByRole('heading', { name: 'PPL block 2' })).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: /^Push/ })).toBeInTheDocument();
});

it('destroys the Routine after confirming and goes back to the Routines list', async () => {
  const { fetch } = fakeApi([], [pushed]);
  renderDetail();
  await screen.findByRole('heading', { name: /^PPL/ });

  await userEvent.click(screen.getByRole('button', { name: 'Destroy PPL' }));
  const confirm = screen.getByRole('group', { name: 'Destroy PPL' });
  expect(confirm).toHaveTextContent('Its Days, Lines and rotation go with it; its Exercises stay in the library.');
  await userEvent.click(within(confirm).getByRole('button', { name: 'Destroy for good' }));

  expect(await screen.findByRole('heading', { name: 'All Routines' })).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith('/wolog/api/routines/1', expect.objectContaining({ method: 'DELETE' }));
});

it('shows why the Routine can’t be destroyed and stays', async () => {
  const { state } = fakeApi([], [pushed]);
  state.routinePinned = true;
  renderDetail();
  await screen.findByRole('heading', { name: /^PPL/ });

  await userEvent.click(screen.getByRole('button', { name: 'Destroy PPL' }));
  await userEvent.click(screen.getByRole('button', { name: 'Destroy for good' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('“PPL” can’t be destroyed: 1 Session points at it or its Days.');
  expect(screen.getByRole('heading', { name: /^PPL/ })).toBeInTheDocument();
});

async function waitForGone(dayName: string) {
  await waitFor(() => expect(screen.queryByRole('button', { name: new RegExp(`^${dayName}`) })).not.toBeInTheDocument());
}

it('Cancel after a refused Duplicate clears the refusal', async () => {
  fakeApi([], [pushed]);
  renderDetail();
  await screen.findByRole('heading', { name: /^PPL/ });
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate PPL' }));
  await userEvent.clear(screen.getByLabelText('Name of the new Routine'));
  await userEvent.type(screen.getByLabelText('Name of the new Routine'), 'Upper Lower');
  await userEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
  await screen.findByRole('alert');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('a Routine already destroyed elsewhere goes back to the Routines list', async () => {
  const { fetch } = fakeApi([], [pushed]);
  renderDetail();
  await screen.findByRole('heading', { name: /^PPL/ });
  fetch.mockResolvedValueOnce(json(404, { code: 'not_found', message: 'That Routine no longer exists.' }));
  await userEvent.click(screen.getByRole('button', { name: 'Destroy PPL' }));
  await userEvent.click(screen.getByRole('button', { name: 'Destroy for good' }));
  expect(await screen.findByRole('heading', { name: 'All Routines' })).toBeInTheDocument();
});

it('sets, changes and clears a Line’s Target', async () => {
  const { fetch, state } = fakeApi([bench], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }] }]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Set the Target of Bench Press (Line 1)' }));
  const form = within(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' }));
  expect(form.queryByRole('button', { name: 'Clear Target' })).not.toBeInTheDocument();
  await userEvent.type(form.getByLabelText('Sets'), '3');
  await userEvent.type(form.getByLabelText('Reps'), '8');
  await userEvent.type(form.getByLabelText('to'), '10');
  await userEvent.type(form.getByLabelText('Weight'), '135');
  await userEvent.click(form.getByRole('button', { name: 'Save Target' }));

  expect(await screen.findByRole('button', { name: 'Change the Target of Bench Press (Line 1)' })).toHaveTextContent(
    'Target 3 × 8–10 @ 135',
  );
  expect(screen.queryByRole('form', { name: /^Target of/ })).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/days/10/lines/20/target',
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ steps: [{ sets: 3, reps_min: 8, reps_max: 10, weight: '135' }] }),
    }),
  );

  // Change: the form opens with the Target; one number of Reps, no Sets or Weight.
  await userEvent.click(screen.getByRole('button', { name: 'Change the Target of Bench Press (Line 1)' }));
  const again = within(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' }));
  expect(again.getByLabelText('Sets')).toHaveValue('3');
  expect(again.getByLabelText('to')).toHaveValue('10');
  await userEvent.clear(again.getByLabelText('Sets'));
  await userEvent.clear(again.getByLabelText('to'));
  await userEvent.clear(again.getByLabelText('Weight'));
  await userEvent.click(again.getByRole('button', { name: 'Save Target' }));
  await screen.findByRole('button', { name: 'Change the Target of Bench Press (Line 1)' });
  expect(state.days[0]!.lines[0]!.target).toEqual({ steps: [{ sets: null, reps_min: 8, reps_max: 8, weight: null }] });
  expect(screen.getByRole('button', { name: /Target of Bench Press/ })).toHaveTextContent(/^Target 8$/);

  await userEvent.click(screen.getByRole('button', { name: 'Change the Target of Bench Press (Line 1)' }));
  await userEvent.click(screen.getByRole('button', { name: 'Clear Target' }));
  expect(await screen.findByRole('button', { name: 'Set the Target of Bench Press (Line 1)' })).toHaveTextContent(
    'Set a Target',
  );
});

it('a Target needs Reps, and a refused Target says why and stays open', async () => {
  const { fetch } = fakeApi([bench], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }] }]);
  renderDetail();
  await expand('Push');
  await userEvent.click(screen.getByRole('button', { name: 'Set the Target of Bench Press (Line 1)' }));
  const form = within(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' }));

  await userEvent.type(form.getByLabelText('Sets'), '3');
  await userEvent.click(form.getByRole('button', { name: 'Save Target' }));
  expect(form.getByRole('alert')).toHaveTextContent('A Target needs Reps.');
  expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/target'), expect.anything());

  await userEvent.type(form.getByLabelText('Reps'), '10');
  await userEvent.type(form.getByLabelText('to'), '8');
  await userEvent.click(form.getByRole('button', { name: 'Save Target' }));
  expect(await screen.findByText('The most Reps can’t be fewer than the fewest, like 8–10.')).toBeInTheDocument();
  expect(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' })).toBeInTheDocument();
});


/** Which Lines of the Day are bracketed in a Circuit, by name. */
function circuitOf(dayName: string) {
  return within(screen.getByRole('list', { name: `Lines of ${dayName}` }))
    .getAllByRole('listitem')
    .map((li) => (li.classList.contains('in-circuit') ? li.querySelector('.name')?.textContent : '—'));
}

it('joins Lines in a Circuit and splits them, from the Line before', async () => {
  const { fetch, state } = fakeApi(
    [],
    [
      {
        id: 10,
        name: 'Push',
        lines: [
          { id: 20, exercise: bench },
          { id: 21, exercise: fly },
          { id: 22, exercise: bench },
        ],
      },
    ],
  );
  renderDetail();
  await expand('Push');
  expect(circuitOf('Push')).toEqual(['—', '—', '—']);
  // The last Line has no next Line to join.
  expect(screen.queryByRole('button', { name: /^Join Bench Press \(Line 3\)/ })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Join Fly (Line 2) and Bench Press (Line 3) in a Circuit' }));
  await screen.findByRole('button', { name: 'Split Fly (Line 2) from Bench Press (Line 3)' });
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/lines',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ line_ids: [20, 21, 22], joined: [false, false, true] }) }),
  );
  expect(circuitOf('Push')).toEqual(['—', 'Fly', 'Bench Press']);
  expect(screen.getByText('Circuit')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Join Bench Press (Line 1) and Fly (Line 2) in a Circuit' }));
  await screen.findByRole('button', { name: 'Split Bench Press (Line 1) from Fly (Line 2)' });
  expect(state.days[0]!.lines.map((l) => l.joined)).toEqual([false, true, true]);

  await userEvent.click(screen.getByRole('button', { name: 'Split Fly (Line 2) from Bench Press (Line 3)' }));
  await screen.findByRole('button', { name: 'Join Fly (Line 2) and Bench Press (Line 3) in a Circuit' });
  expect(circuitOf('Push')).toEqual(['Bench Press', 'Fly', '—']);
});

it('a Line moved inside a Circuit joins it, and one moving within it stays', async () => {
  const { fetch } = fakeApi(
    [],
    [
      {
        id: 10,
        name: 'Push',
        lines: [
          { id: 20, exercise: bench, joined: false },
          { id: 21, exercise: fly, joined: true },
          { id: 22, exercise: bench, joined: false },
        ],
      },
    ],
  );
  renderDetail();
  await expand('Push');
  expect(circuitOf('Push')).toEqual(['Bench Press', 'Fly', '—']);

  // The last Bench Press moves up between the two: it joins.
  await userEvent.click(screen.getByRole('button', { name: 'Move Bench Press (Line 3) up' }));
  await screen.findByRole('button', { name: 'Move Fly (Line 3) up' });
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/lines',
    expect.objectContaining({ body: JSON.stringify({ line_ids: [20, 22, 21], joined: [false, true, true] }) }),
  );
  expect(circuitOf('Push')).toEqual(['Bench Press', 'Bench Press', 'Fly']);

  // Fly moves up within the Circuit and stays in it.
  await userEvent.click(screen.getByRole('button', { name: 'Move Fly (Line 3) up' }));
  await screen.findByRole('button', { name: 'Move Fly (Line 2) up' });
  expect(circuitOf('Push')).toEqual(['Bench Press', 'Fly', 'Bench Press']);
});

it('a Line moved out of a Circuit leaves it, and a Circuit left with one Line is gone', async () => {
  const { fetch } = fakeApi(
    [],
    [
      {
        id: 10,
        name: 'Push',
        lines: [
          { id: 20, exercise: bench, joined: false },
          { id: 21, exercise: fly, joined: true },
          { id: 22, exercise: bench, joined: false },
        ],
      },
    ],
  );
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Move Fly (Line 2) down' }));
  await screen.findByRole('button', { name: 'Move Fly (Line 3) up' });
  expect(fetch).toHaveBeenLastCalledWith(
    '/wolog/api/days/10/lines',
    expect.objectContaining({ body: JSON.stringify({ line_ids: [20, 22, 21], joined: [false, false, false] }) }),
  );
  expect(circuitOf('Push')).toEqual(['—', '—', '—']);
});

it('sets, changes and clears a Line’s Cue', async () => {
  const { fetch, state } = fakeApi([], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }] }]);
  renderDetail();
  await expand('Push');

  await userEvent.click(screen.getByRole('button', { name: 'Add the Cue of Bench Press (Line 1)' }));
  const form = within(screen.getByRole('form', { name: 'Cue of Bench Press (Line 1)' }));
  expect(form.queryByRole('button', { name: 'Clear Cue' })).not.toBeInTheDocument();
  await userEvent.type(form.getByLabelText('Cue'), 'Pause on the chest{Enter}then press');
  await userEvent.click(form.getByRole('button', { name: 'Save Cue' }));

  const link = await screen.findByRole('button', { name: 'Change the Cue of Bench Press (Line 1)' });
  expect(link).toHaveTextContent('Pause on the chest then press');
  expect(screen.queryByRole('form', { name: /^Cue of/ })).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/days/10/lines/20/cue',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ text: 'Pause on the chest\nthen press' }) }),
  );

  await userEvent.click(link);
  const again = within(screen.getByRole('form', { name: 'Cue of Bench Press (Line 1)' }));
  expect(again.getByLabelText('Cue')).toHaveValue('Pause on the chest\nthen press');
  await userEvent.click(again.getByRole('button', { name: 'Clear Cue' }));
  await screen.findByRole('button', { name: 'Add the Cue of Bench Press (Line 1)' });
  expect(state.days[0]!.lines[0]!.cue).toBeNull();
});

it('a refused Cue says why and keeps the form open', async () => {
  fakeApi([], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }] }]);
  renderDetail();
  await expand('Push');
  await userEvent.click(screen.getByRole('button', { name: 'Add the Cue of Bench Press (Line 1)' }));
  const form = within(screen.getByRole('form', { name: 'Cue of Bench Press (Line 1)' }));
  // The field stops at 1000; a longer one only arrives from elsewhere, so set it directly.
  const field = form.getByLabelText('Cue');
  field.removeAttribute('maxLength');
  await userEvent.click(field);
  await userEvent.paste('x'.repeat(1001));
  await userEvent.click(form.getByRole('button', { name: 'Save Cue' }));
  expect(await screen.findByText('A Cue can be at most 1000 characters.')).toBeInTheDocument();
  expect(screen.getByRole('form', { name: 'Cue of Bench Press (Line 1)' })).toBeInTheDocument();
});

it('a Target can have several steps, added with + Step and removed with ✕', async () => {
  const { fetch, state } = fakeApi([bench], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }] }]);
  renderDetail();
  await expand('Push');
  await userEvent.click(screen.getByRole('button', { name: 'Set the Target of Bench Press (Line 1)' }));
  const form = within(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' }));
  // One step has no heading and no ✕.
  expect(form.queryByRole('group', { name: 'Step 1' })).not.toBeInTheDocument();
  expect(form.queryByRole('button', { name: /^Remove step/ })).not.toBeInTheDocument();

  await userEvent.type(form.getByLabelText('Sets'), '2');
  await userEvent.type(form.getByLabelText('Reps'), '12');
  await userEvent.type(form.getByLabelText('Weight'), '30');
  await userEvent.click(form.getByRole('button', { name: '+ Step' }));
  await userEvent.click(form.getByRole('button', { name: '+ Step' }));
  const step = (n: number) => within(form.getByRole('group', { name: `Step ${n}` }));
  expect(step(1).getByLabelText('Weight')).toHaveValue('30');
  await userEvent.type(step(2).getByLabelText('Sets'), '9');
  await userEvent.click(form.getByRole('button', { name: 'Remove step 2' }));
  await userEvent.type(step(2).getByLabelText('Sets'), '1');
  await userEvent.type(step(2).getByLabelText('Reps'), '6');
  await userEvent.type(step(2).getByLabelText('to'), '8');
  await userEvent.type(step(2).getByLabelText('Weight'), '50');
  await userEvent.click(form.getByRole('button', { name: 'Save Target' }));

  expect(await screen.findByRole('button', { name: 'Change the Target of Bench Press (Line 1)' })).toHaveTextContent(
    'Target 2 × 12 @ 30, 1 × 6–8 @ 50',
  );
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/days/10/lines/20/target',
    expect.objectContaining({
      body: JSON.stringify({
        steps: [
          { sets: 2, reps_min: 12, reps_max: 12, weight: '30' },
          { sets: 1, reps_min: 6, reps_max: 8, weight: '50' },
        ],
      }),
    }),
  );

  // It opens again with both steps; removing one leaves a plain Target.
  await userEvent.click(screen.getByRole('button', { name: 'Change the Target of Bench Press (Line 1)' }));
  const again = within(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' }));
  expect(within(again.getByRole('group', { name: 'Step 2' })).getByLabelText('to')).toHaveValue('8');
  await userEvent.click(again.getByRole('button', { name: 'Remove step 1' }));
  expect(again.queryByRole('group', { name: 'Step 1' })).not.toBeInTheDocument();
  await userEvent.click(again.getByRole('button', { name: 'Save Target' }));
  await screen.findByRole('button', { name: 'Change the Target of Bench Press (Line 1)' });
  expect(state.days[0]!.lines[0]!.target).toEqual({ steps: [{ sets: 1, reps_min: 6, reps_max: 8, weight: '50' }] });
});

it('a step with no Reps, or a refused step, is named', async () => {
  fakeApi([bench], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench }] }]);
  renderDetail();
  await expand('Push');
  await userEvent.click(screen.getByRole('button', { name: 'Set the Target of Bench Press (Line 1)' }));
  const form = within(screen.getByRole('form', { name: 'Target of Bench Press (Line 1)' }));
  await userEvent.type(form.getByLabelText('Sets'), '2');
  await userEvent.type(form.getByLabelText('Reps'), '12');
  await userEvent.click(form.getByRole('button', { name: '+ Step' }));
  await userEvent.click(form.getByRole('button', { name: 'Save Target' }));
  expect(form.getByRole('alert')).toHaveTextContent('Step 2 needs Reps.');

  const step2 = within(form.getByRole('group', { name: 'Step 2' }));
  await userEvent.type(step2.getByLabelText('Reps'), '8');
  await userEvent.type(step2.getByLabelText('to'), '6');
  await userEvent.click(form.getByRole('button', { name: 'Save Target' }));
  expect(await screen.findByText('Step 2: The most Reps can’t be fewer than the fewest, like 8–10.')).toBeInTheDocument();
});

const steps = {
  steps: [
    { sets: 2, reps_min: 12, reps_max: 12, weight: '30' },
    { sets: 1, reps_min: 6, reps_max: 8, weight: '50' },
  ],
};
const raise = { id: 4, name: 'Lat Raise', retired: false };

/** Day 4 comes first in the rotation, though created last. */
function copyRoutine() {
  return fakeApi(
    [bench, fly, raise],
    [
      {
        id: 10,
        name: 'Day 1',
        lines: [
          { id: 20, exercise: raise, target: steps, cue: 'Last set: rest-pause' },
          { id: 21, exercise: bench },
        ],
      },
      {
        id: 11,
        name: 'Day 4',
        lines: [
          { id: 30, exercise: fly, cue: 'Slow negatives' },
          { id: 31, exercise: raise },
          { id: 32, exercise: bench, target: { steps: [{ sets: 3, reps_min: 8, reps_max: 10, weight: null }] } },
        ],
      },
    ],
    [
      { id: 1011, day_id: 11 },
      { id: 1010, day_id: 10 },
    ],
  );
}

it('Copy from… offers the Routine’s other Lines with a Target or Cue, by Day in rotation order', async () => {
  copyRoutine();
  renderDetail();
  await expand('Day 4');
  await userEvent.click(screen.getByRole('button', { name: 'Copy a Target and Cue onto Lat Raise (Line 2)' }));
  const form = within(screen.getByRole('form', { name: 'Copy onto Lat Raise (Line 2)' }));
  const groups = form.getAllByRole('group').map((g) => [
    g.getAttribute('label'),
    within(g)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ]);
  expect(groups).toEqual([
    ['Day 4', ['Fly (Line 1) · “Slow negatives”', 'Bench Press (Line 3) · 3 × 8–10']],
    ['Day 1', ['Lat Raise (Line 1) · 2 × 12 @ 30, 1 × 6–8 @ 50 · “Last set: rest-pause”']],
  ]);
  expect(form.getByRole('button', { name: 'Copy' })).toBeDisabled();
});

it('Copy from… is not offered when no other Line has a Target or Cue', async () => {
  fakeApi([bench, fly], [{ id: 10, name: 'Push', lines: [{ id: 20, exercise: bench, cue: 'Tuck' }, { id: 21, exercise: fly }] }]);
  renderDetail();
  await expand('Push');
  expect(screen.getByRole('button', { name: 'Copy a Target and Cue onto Fly (Line 2)' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Copy a Target and Cue onto Bench Press (Line 1)' })).not.toBeInTheDocument();
});

it('copies another Day’s Target and Cue onto a Line with neither, without asking', async () => {
  const { fetch, state } = copyRoutine();
  renderDetail();
  await expand('Day 4');
  await userEvent.click(screen.getByRole('button', { name: 'Copy a Target and Cue onto Lat Raise (Line 2)' }));
  const form = within(screen.getByRole('form', { name: 'Copy onto Lat Raise (Line 2)' }));
  await userEvent.selectOptions(form.getByLabelText('Copy the Target and Cue of'), '20');
  await userEvent.click(form.getByRole('button', { name: 'Copy' }));

  expect(
    await screen.findByRole('button', { name: 'Change the Target of Lat Raise (Line 2)' }),
  ).toHaveTextContent('Target 2 × 12 @ 30, 1 × 6–8 @ 50');
  expect(screen.getByRole('button', { name: 'Change the Cue of Lat Raise (Line 2)' })).toHaveTextContent(
    'Last set: rest-pause',
  );
  expect(screen.queryByRole('form', { name: /^Copy onto/ })).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(
    '/wolog/api/days/11/lines/31/copy-from',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ line_id: 20 }) }),
  );
  expect(state.days[0]!.lines[0]!.cue).toBe('Last set: rest-pause');
});

it('replacing a Target or Cue asks first, and Keep mine changes nothing', async () => {
  const { fetch, state } = copyRoutine();
  renderDetail();
  await expand('Day 4');
  await userEvent.click(screen.getByRole('button', { name: 'Copy a Target and Cue onto Bench Press (Line 3)' }));
  const form = within(screen.getByRole('form', { name: 'Copy onto Bench Press (Line 3)' }));
  await userEvent.selectOptions(form.getByLabelText('Copy the Target and Cue of'), '30');
  await userEvent.click(form.getByRole('button', { name: 'Copy' }));

  const confirm = within(form.getByRole('group', { name: 'Replace the Target of Bench Press (Line 3)' }));
  expect(confirm.getByText('Replace the Target of Bench Press (Line 3) with those of Fly (Line 1)?')).toBeInTheDocument();
  await userEvent.click(confirm.getByRole('button', { name: 'Keep mine' }));
  expect(form.queryByRole('group', { name: /^Replace/ })).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalledWith('/wolog/api/days/11/lines/32/copy-from', expect.anything());

  await userEvent.click(form.getByRole('button', { name: 'Copy' }));
  await userEvent.click(form.getByRole('button', { name: 'Replace' }));
  // Fly has a Cue and no Target: the Target goes, the Cue comes.
  expect(await screen.findByRole('button', { name: 'Set the Target of Bench Press (Line 3)' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Change the Cue of Bench Press (Line 3)' })).toHaveTextContent('Slow negatives');
  expect(state.days[1]!.lines[2]!.target).toBeNull();
});
