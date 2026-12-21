import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { AppRoutes } from '../App';
import { localToday, shownDate } from '../dates';
import { fakeTodayApi, type FakeRoutine } from './fakeApi';

afterEach(() => vi.unstubAllGlobals());

const ppl = (): FakeRoutine => ({
  id: 1,
  name: 'PPL',
  engaged: true,
  turns: ['Push', 'Pull'],
  skips: [],
  lines: { Push: ['Bench Press', 'Dips'], Pull: ['Rows'] },
});
const ul = (): FakeRoutine => ({
  id: 2,
  name: 'Upper Lower',
  engaged: false,
  turns: ['Upper'],
  skips: [],
  lines: { Upper: ['Overhead Press'] },
});

function renderToday() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

async function startPush() {
  renderToday();
  await userEvent.click(await screen.findByRole('button', { name: 'Start Push' }));
  return within(await screen.findByRole('region', { name: 'Logger' }));
}

function writes(fetch: ReturnType<typeof fakeTodayApi>['fetch']) {
  return fetch.mock.calls.filter(([, init]) => init?.method === 'POST' || init?.method === 'PUT');
}

async function fill(logger: ReturnType<typeof within>, weight: string, reps: string) {
  await userEvent.clear(logger.getByLabelText('Weight (lb)'));
  await userEvent.type(logger.getByLabelText('Weight (lb)'), weight);
  await userEvent.clear(logger.getByLabelText('Reps'));
  await userEvent.type(logger.getByLabelText('Reps'), reps);
}

it('Start only opens the Lines in the logger; nothing is saved', async () => {
  const { fetch } = fakeTodayApi([ppl()]);
  const logger = await startPush();

  expect(logger.getByRole('heading', { name: 'Push' })).toBeInTheDocument();
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  expect(strip.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bench Press 0', 'Dips 0', '+ Line']);
  expect(logger.getByRole('heading', { name: 'Bench Press' })).toBeInTheDocument();
  expect(logger.getByLabelText('Date')).toHaveValue(localToday());
  expect(logger.getByLabelText('Date')).toHaveAttribute('max', localToday());
  expect(logger.getByRole('button', { name: 'Save Set 1' })).toBeInTheDocument();
  expect(writes(fetch)).toEqual([]);

  await userEvent.click(logger.getByRole('button', { name: 'Close' }));
  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
  expect(writes(fetch)).toEqual([]);
});

it('the first Set creates the Session from the Day’s Lines, pinning the suggestion', async () => {
  const { fetch, sessions } = fakeTodayApi([ppl()]);
  const logger = await startPush();

  await fill(logger, '45', '8');
  await userEvent.click(logger.getByRole('button', { name: 'Working' }));
  await userEvent.type(logger.getByLabelText('Note'), ' felt easy ');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));

  expect(await logger.findByRole('button', { name: 'Save Set 2' })).toBeInTheDocument();
  expect(writes(fetch)).toHaveLength(1);
  const [url, init] = writes(fetch)[0]!;
  expect(url).toBe('/wolog/api/sessions');
  expect(JSON.parse(init!.body as string)).toEqual({
    date: localToday(),
    today: localToday(),
    routine_id: 1,
    turn_id: 100,
    day_lines: [1000, 1001],
    lines: [
      { day_line_id: 1000, joined: false, sets: [{ reps: 8, weight: '45', warmup: true, note: 'felt easy' }] },
      { day_line_id: 1001, joined: false, sets: [] },
    ],
  });
  expect(sessions).toHaveLength(1);

  const sets = within(logger.getByRole('list', { name: 'Today’s Sets' }));
  const chip = sets.getByRole('button');
  expect(chip).toHaveTextContent(/^45 × 8 Warmup\s*• Note$/);
  expect(chip).toHaveClass('warmup');
  // Weight and Reps stay; the mark resets to Working and the Note to blank.
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('45');
  expect(logger.getByLabelText('Reps')).toHaveValue('8');
  expect(logger.getByRole('button', { name: 'Working' })).toHaveAttribute('aria-pressed', 'false');
  expect(logger.getByLabelText('Note')).toHaveValue('');
  expect(logger.getByRole('button', { name: /^Bench Press/ })).toHaveTextContent('Bench Press 1');
  // Once saved, the date is shown, not edited.
  expect(logger.queryByLabelText('Date')).not.toBeInTheDocument();
});

it('later Sets are written as the whole post-state of the Session', async () => {
  const { fetch } = fakeTodayApi([ppl()]);
  const logger = await startPush();
  await fill(logger, '135', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });

  await fill(logger, '140', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 2' }));
  await logger.findByRole('button', { name: 'Save Set 3' });

  const [url, init] = writes(fetch)[1]!;
  expect(url).toMatch(/\/wolog\/api\/sessions\/\d+$/);
  expect(init!.method).toBe('PUT');
  const lines = (JSON.parse(init!.body as string) as { lines: { id: number; sets: unknown[] }[] }).lines;
  expect(lines).toHaveLength(2);
  expect(lines[0]!.sets).toEqual([
    { id: expect.any(Number), reps: 5, weight: '135', warmup: false, note: null },
    { reps: 5, weight: '140', warmup: false, note: null },
  ]);
  expect(lines[1]!.sets).toEqual([]);
  const sets = within(logger.getByRole('list', { name: 'Today’s Sets' }));
  expect(sets.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['135 × 5', '140 × 5']);
});

it('steppers move Weight by 5 and Reps by 1, never below 0 and 1, and the values stay editable', async () => {
  fakeTodayApi([ppl()]);
  const logger = await startPush();
  const weight = logger.getByLabelText('Weight (lb)');
  const reps = logger.getByLabelText('Reps');

  await userEvent.click(logger.getByRole('button', { name: 'Weight +5' }));
  expect(weight).toHaveValue('5');
  await userEvent.click(logger.getByRole('button', { name: 'Weight −5' }));
  await userEvent.click(logger.getByRole('button', { name: 'Weight −5' }));
  expect(weight).toHaveValue('0');
  await userEvent.type(weight, '{backspace}22.5');
  await userEvent.click(logger.getByRole('button', { name: 'Weight +5' }));
  expect(weight).toHaveValue('27.5');

  await userEvent.click(logger.getByRole('button', { name: 'Reps −1' }));
  expect(reps).toHaveValue('1');
  await userEvent.click(logger.getByRole('button', { name: 'Reps +1' }));
  expect(reps).toHaveValue('2');
});

it('Previous and Next Line, and the chip strip, move one Line at a time and start its inputs afresh', async () => {
  fakeTodayApi([ppl()]);
  const logger = await startPush();
  expect(logger.getByRole('button', { name: 'Previous Line' })).toBeDisabled();
  await fill(logger, '100', '5');

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  expect(logger.getByRole('heading', { name: 'Dips' })).toBeInTheDocument();
  expect(logger.getByRole('button', { name: /^Dips/ })).toHaveAttribute('aria-current', 'true');
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('');
  expect(logger.getByRole('button', { name: 'Next Line' })).toBeDisabled();

  await userEvent.click(logger.getByRole('button', { name: /^Bench Press/ }));
  expect(logger.getByRole('heading', { name: 'Bench Press' })).toBeInTheDocument();
});

it('a refused Set says why and keeps the inputs', async () => {
  const { fetch } = fakeTodayApi([ppl()]);
  const logger = await startPush();
  await fill(logger, '100', '2.5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Reps must be a whole number above 0.');
  expect(writes(fetch)).toEqual([]);
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('100');
});

it('if the Engaged Routine switched before the first Set, the save is refused and the logger reloads', async () => {
  const { routines, sessions } = fakeTodayApi([ppl(), ul()]);
  const logger = await startPush();
  for (const r of routines) r.engaged = r.id === 2; // switched elsewhere

  await fill(logger, '100', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('The Engaged Routine is now “Upper Lower”.');
  const reloaded = within(await screen.findByRole('region', { name: 'Logger' }));
  expect(await reloaded.findByRole('heading', { name: 'Upper' })).toBeInTheDocument();
  expect(reloaded.getByRole('heading', { name: 'Overhead Press' })).toBeInTheDocument();
  expect(sessions).toEqual([]);
});

it('a date that has a Session opens it, and today’s Session stays after switching Routines', async () => {
  const { sessions } = fakeTodayApi([ppl(), ul()]);
  const logger = await startPush();
  await fill(logger, '135', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(sessions).toHaveLength(1);

  await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name: 'Upper Lower' }));

  const after = within(await screen.findByRole('region', { name: 'Logger' }));
  expect(after.getByText('PPL')).toBeInTheDocument();
  expect(after.getByRole('heading', { name: 'Push' })).toBeInTheDocument();
  expect(after.getByRole('button', { name: 'Save Set 2' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: /^Up next/ })).not.toBeInTheDocument();
});

it('opening Today on a date with a Session opens that Session', async () => {
  fakeTodayApi(
    [ppl()],
    [
      {
        id: 5,
        date: localToday(),
        routine: { id: 1, name: 'PPL' },
        day: { id: 101, name: 'Pull' },
        turn_id: 101,
        version: 1,
        lines: [{ id: 6, exercise: { id: 9, name: 'Rows', retired: false }, sets: [{ id: 7, reps: 10, weight: '95', warmup: false, note: null }] }],
      },
    ],
  );
  renderToday();
  const logger = within(await screen.findByRole('region', { name: 'Logger' }));
  expect(logger.getByRole('heading', { name: 'Pull' })).toBeInTheDocument();
  expect(logger.getByText('Today')).toBeInTheDocument();
  expect(logger.getByRole('button', { name: 'Save Set 2' })).toBeInTheDocument();
});

it('changing the logger’s date to one with a Session opens that Session', async () => {
  fakeTodayApi(
    [ppl()],
    [
      {
        id: 5,
        date: '2026-01-05',
        routine: { id: 1, name: 'PPL' },
        day: { id: 101, name: 'Pull' },
        turn_id: 101,
        version: 1,
        lines: [{ id: 6, exercise: { id: 9, name: 'Rows', retired: false }, sets: [] }],
      },
    ],
  );
  const logger = await startPush();
  // A date picker sets the whole date at once.
  fireEvent.change(logger.getByLabelText('Date'), { target: { value: '2026-01-05' } });

  expect(await screen.findByRole('heading', { name: 'Pull' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Back to today' }));
  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
});

it('a Day with no Lines says so, and + Line adds one before the first Set', async () => {
  const { fetch } = fakeTodayApi([{ ...ppl(), lines: {} }]);
  const logger = await startPush();
  expect(logger.getByText('Push has no Lines. Add one with + Line.')).toBeInTheDocument();

  await userEvent.click(logger.getByRole('button', { name: '+ Line' }));
  await userEvent.type(logger.getByLabelText('Exercise'), '  Goblet   Squat ');
  await userEvent.click(logger.getByRole('button', { name: 'Add' }));
  expect(logger.getByRole('heading', { name: 'Goblet Squat' })).toBeInTheDocument();
  expect(writes(fetch)).toEqual([]);

  await fill(logger, '50', '10');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  const body = JSON.parse(writes(fetch)[0]![1]!.body as string) as { lines: unknown[] };
  expect(body.lines).toEqual([
    { name: '  Goblet   Squat ', joined: false, sets: [{ reps: 10, weight: '50', warmup: false, note: null }] },
  ]);
});

// Editing a Session (#21)

async function loggedPush(fake: ReturnType<typeof fakeTodayApi>, ...sets: [string, string][]) {
  const logger = await startPush();
  for (const [i, [weight, reps]] of sets.entries()) {
    await fill(logger, weight, reps);
    await userEvent.click(logger.getByRole('button', { name: `Save Set ${i + 1}` }));
    await logger.findByRole('button', { name: `Save Set ${i + 2}` });
  }
  expect(fake.sessions).toHaveLength(1);
  return logger;
}

function chips(logger: ReturnType<typeof within>) {
  const list = logger.queryByRole('list', { name: 'Today’s Sets' });
  return list ? within(list).getAllByRole('button').map((b) => b.textContent) : [];
}

function lastWrite(fetch: ReturnType<typeof fakeTodayApi>['fetch']) {
  const [url, init] = writes(fetch).at(-1)!;
  return { url, method: init!.method, body: JSON.parse(init!.body as string) as { version: number; lines: { id?: number; name?: string; sets: unknown[] }[] } };
}

it('tapping a Set chip opens an edit sheet that edits any field', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['135', '5']);

  await userEvent.click(logger.getByRole('button', { name: '135 × 5' }));
  const sheet = within(logger.getByRole('dialog', { name: 'Set 1' }));
  expect(sheet.getByLabelText('Weight (lb)')).toHaveValue('135');
  expect(sheet.getByLabelText('Reps')).toHaveValue('5');
  await userEvent.click(sheet.getByRole('button', { name: 'Weight +5' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Reps −1' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Working' }));
  await userEvent.type(sheet.getByLabelText('Note'), 'paused');
  await userEvent.click(sheet.getByRole('button', { name: 'Save' }));

  await waitFor(() => expect(chips(logger)).toEqual(['140 × 4 Warmup• Note']));
  expect(logger.queryByRole('dialog')).not.toBeInTheDocument();
  const { method, body } = lastWrite(fake.fetch);
  expect(method).toBe('PUT');
  expect(body.version).toBe(1);
  expect(body.lines[0]!.sets).toEqual([{ id: expect.any(Number), reps: 4, weight: '140', warmup: true, note: 'paused' }]);

  // The full Note is in the sheet.
  await userEvent.click(logger.getByRole('button', { name: /^140 × 4/ }));
  expect(within(logger.getByRole('dialog', { name: 'Set 1' })).getByLabelText('Note')).toHaveValue('paused');
});

it('an invalid edit is refused and the sheet stays open', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['135', '5']);
  await userEvent.click(logger.getByRole('button', { name: '135 × 5' }));
  const sheet = within(logger.getByRole('dialog', { name: 'Set 1' }));
  await userEvent.clear(sheet.getByLabelText('Reps'));
  await userEvent.type(sheet.getByLabelText('Reps'), '0');
  await userEvent.click(sheet.getByRole('button', { name: 'Save' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Reps must be a whole number above 0.');
  expect(logger.getByRole('dialog', { name: 'Set 1' })).toBeInTheDocument();
  expect(chips(logger)).toEqual(['135 × 5']);
});

it('Sets move earlier and later within their Line', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['100', '5'], ['110', '5'], ['120', '5']);

  await userEvent.click(logger.getByRole('button', { name: '120 × 5' }));
  let sheet = within(logger.getByRole('dialog', { name: 'Set 3' }));
  expect(sheet.getByRole('button', { name: 'Later' })).toBeDisabled();
  await userEvent.click(sheet.getByRole('button', { name: 'Earlier' }));
  await screen.findByRole('dialog', { name: 'Set 2' });
  expect(chips(logger)).toEqual(['100 × 5', '120 × 5', '110 × 5']);

  sheet = within(logger.getByRole('dialog', { name: 'Set 2' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Earlier' }));
  await screen.findByRole('dialog', { name: 'Set 1' });
  expect(chips(logger)).toEqual(['120 × 5', '100 × 5', '110 × 5']);
  expect(within(logger.getByRole('dialog', { name: 'Set 1' })).getByRole('button', { name: 'Earlier' })).toBeDisabled();
});

it('Delete in the sheet removes the Set; deleting the last Set erases the Session', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['100', '5'], ['110', '5']);

  await userEvent.click(logger.getByRole('button', { name: '100 × 5' }));
  await userEvent.click(within(logger.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(chips(logger)).toEqual(['110 × 5']);

  await userEvent.click(logger.getByRole('button', { name: '110 × 5' }));
  await userEvent.click(within(logger.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
  expect(await screen.findByRole('status')).toHaveTextContent('The Session is gone: it had no Sets left.');
  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
  expect(fake.sessions).toEqual([]);
});

it('+ Line attaches or creates an Exercise as a new Line at the end, and opens it', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['135', '5']);

  await userEvent.click(logger.getByRole('button', { name: '+ Line' }));
  // The picker offers live Exercises.
  await waitFor(() =>
    expect([...document.querySelectorAll('#add-line-picks option')].map((o) => o.getAttribute('value'))).toEqual([
      'Bench Press',
      'Dips',
    ]),
  );
  await userEvent.type(logger.getByLabelText('Exercise'), 'bench press');
  await userEvent.click(logger.getByRole('button', { name: 'Add' }));

  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await waitFor(() =>
    expect(strip.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bench Press 1', 'Dips 0', 'Bench Press 0', '+ Line']),
  );
  expect(strip.getAllByRole('button')[2]).toHaveAttribute('aria-current', 'true');
  expect(logger.queryByLabelText('Exercise')).not.toBeInTheDocument();
  const { body } = lastWrite(fake.fetch);
  expect(body.lines.at(-1)).toEqual({ name: 'bench press', sets: [], joined: false });
});

it('+ Line refuses a Retired Exercise and keeps the name typed', async () => {
  const fake = fakeTodayApi([ppl()], [], ['Old Press']);
  const logger = await loggedPush(fake, ['135', '5']);
  await userEvent.click(logger.getByRole('button', { name: '+ Line' }));
  await userEvent.type(logger.getByLabelText('Exercise'), 'Old Press');
  await userEvent.click(logger.getByRole('button', { name: 'Add' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('“Old Press” is a Retired Exercise.');
  expect(logger.getByLabelText('Exercise')).toHaveValue('Old Press');
  expect(fake.sessions[0]!.lines).toHaveLength(2);
});

it('Remove Line is offered only while the Line has no Sets', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['135', '5']);
  expect(logger.queryByRole('button', { name: 'Remove Line' })).not.toBeInTheDocument();

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  await userEvent.click(logger.getByRole('button', { name: 'Remove Line' }));

  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await waitFor(() => expect(strip.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bench Press 1', '+ Line']));
  expect(lastWrite(fake.fetch).body.lines).toHaveLength(1);
});

it('before the first Set, removed Lines are left out of the new Session', async () => {
  const { fetch } = fakeTodayApi([ppl()]);
  const logger = await startPush();
  await userEvent.click(logger.getByRole('button', { name: 'Remove Line' }));
  expect(logger.getByRole('heading', { name: 'Dips' })).toBeInTheDocument();

  await fill(logger, '0', '10');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  const body = JSON.parse(writes(fetch)[0]![1]!.body as string) as { day_lines: number[]; lines: unknown[] };
  expect(body.day_lines).toEqual([1000, 1001]);
  expect(body.lines).toEqual([
    { day_line_id: 1001, joined: false, sets: [{ reps: 10, weight: '0', warmup: false, note: null }] },
  ]);
});

it('Delete Session asks first, then erases it and goes back to Up next', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['135', '5']);

  await userEvent.click(logger.getByRole('button', { name: 'Delete Session…' }));
  await userEvent.click(logger.getByRole('button', { name: 'Keep it' }));
  expect(fake.sessions).toHaveLength(1);

  await userEvent.click(logger.getByRole('button', { name: 'Delete Session…' }));
  await userEvent.click(within(logger.getByRole('group', { name: 'Delete Session' })).getByRole('button', { name: 'Delete Session' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Session deleted.');
  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
  expect(fake.sessions).toEqual([]);
  expect(fake.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/wolog\/api\/sessions\/\d+$/), expect.objectContaining({ method: 'DELETE' }));
});

it('a write refused because the Session changed elsewhere reloads it', async () => {
  const fake = fakeTodayApi([ppl()]);
  const logger = await loggedPush(fake, ['135', '5']);
  const session = fake.sessions[0]!;
  session.lines[0]!.sets.push({ id: 77, reps: 3, weight: '150', warmup: false, note: null });
  session.version += 1; // saved on another device

  await fill(logger, '140', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 2' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('This Session changed since you loaded it.');
  await waitFor(() => expect(chips(logger)).toEqual(['135 × 5', '150 × 3']));
});

// Pick another Day and Change-Day (#22)

const ppl3 = (): FakeRoutine => ({
  id: 1,
  name: 'PPL',
  engaged: true,
  turns: ['Push', 'Pull', 'Legs'],
  skips: [],
  lines: { Push: ['Bench Press'], Pull: ['Rows'], Legs: ['Squat'], Arms: ['Curls'] },
  offRotation: ['Arms'],
});

it('Pick another Day lists the Days on the rotation; the card then notes what was suggested', async () => {
  fakeTodayApi([ppl3()]);
  renderToday();
  const card = within(await screen.findByRole('region', { name: /^Up next/ }));

  await userEvent.click(card.getByRole('button', { name: 'Pick another Day' }));
  const picker = within(card.getByRole('group', { name: 'Days on the rotation' }));
  expect(picker.getAllByRole('button').map((b) => b.textContent)).toEqual(['Push', 'Pull', 'Legs']);
  await userEvent.click(picker.getByRole('button', { name: 'Legs' }));

  expect(card.getByText('Legs')).toHaveClass('suggested-day');
  expect(card.getByText('Suggested: Push')).toBeInTheDocument();
  expect(card.queryByRole('button', { name: 'Skip it' })).not.toBeInTheDocument();
  await userEvent.click(card.getByRole('button', { name: 'Back to Push' }));
  expect(card.getByText('Push')).toHaveClass('suggested-day');
  expect(card.queryByText(/^Suggested:/)).not.toBeInTheDocument();
});

it('starting a picked Day opens its Lines, and the first Set pins it over the suggestion', async () => {
  const { fetch, sessions } = fakeTodayApi([ppl3()]);
  renderToday();
  const card = within(await screen.findByRole('region', { name: /^Up next/ }));
  await userEvent.click(card.getByRole('button', { name: 'Pick another Day' }));
  await userEvent.click(within(card.getByRole('group', { name: 'Days on the rotation' })).getByRole('button', { name: 'Legs' }));
  await userEvent.click(card.getByRole('button', { name: 'Start Legs' }));

  const logger = within(await screen.findByRole('region', { name: 'Logger' }));
  expect(logger.getByRole('heading', { name: 'Legs' })).toBeInTheDocument();
  expect(logger.getByText('Suggested: Push')).toBeInTheDocument();
  expect(logger.getByRole('heading', { name: 'Squat' })).toBeInTheDocument();

  await fill(logger, '225', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  const body = JSON.parse(writes(fetch)[0]![1]!.body as string) as Record<string, unknown>;
  expect(body).toMatchObject({ turn_id: 100, day_id: 102, day_lines: [1020] });
  expect(sessions[0]!.day.name).toBe('Legs');
});

it('Change Day offers every Day of the Session’s Routine and relabels it, keeping Lines and Sets', async () => {
  const fake = fakeTodayApi([ppl3()]);
  const logger = await loggedPush(fake, ['135', '5']);

  await userEvent.click(logger.getByRole('button', { name: 'Change Day…' }));
  const select = logger.getByLabelText('Day');
  expect([...(select as HTMLSelectElement).options].map((o) => o.text)).toEqual(['Push', 'Pull', 'Legs', 'Arms']);
  expect(select).toHaveValue('100');
  await userEvent.selectOptions(select, 'Arms');
  await userEvent.click(logger.getByRole('button', { name: 'Change' }));

  expect(await logger.findByRole('heading', { name: 'Arms' })).toBeInTheDocument();
  expect(logger.getByRole('heading', { name: 'Bench Press' })).toBeInTheDocument();
  expect(chips(logger)).toEqual(['135 × 5']);
  const { body } = lastWrite(fake.fetch);
  expect(body).toMatchObject({ version: 1, day_id: 150 });
  expect(body.lines[0]!.sets).toHaveLength(1);
  expect(fake.sessions[0]!.turn_id).toBeNull();
});

async function pickAndStart(day: string) {
  renderToday();
  const card = within(await screen.findByRole('region', { name: /^Up next/ }));
  await userEvent.click(card.getByRole('button', { name: 'Pick another Day' }));
  await userEvent.click(within(card.getByRole('group', { name: 'Days on the rotation' })).getByRole('button', { name: day }));
  await userEvent.click(card.getByRole('button', { name: `Start ${day}` }));
  return within(await screen.findByRole('region', { name: 'Logger' }));
}

it('a picked Day taken off the rotation meanwhile is refused, and the logger reloads on the suggestion', async () => {
  const { routines, sessions } = fakeTodayApi([ppl3()]);
  const logger = await pickAndStart('Legs');
  routines[0]!.turns = ['Push', 'Pull']; // Legs dropped elsewhere

  await fill(logger, '225', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('not on the rotation');
  expect(await screen.findByRole('heading', { name: 'Push' })).toBeInTheDocument();
  expect(screen.queryByText(/^Suggested:/)).not.toBeInTheDocument();
  expect(sessions).toEqual([]);
});

it('the pick is used up by the Session it started', async () => {
  const fake = fakeTodayApi([ppl3()]);
  const logger = await pickAndStart('Legs');
  await fill(logger, '225', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });

  await userEvent.click(logger.getByRole('button', { name: 'Delete Session…' }));
  await userEvent.click(within(logger.getByRole('group', { name: 'Delete Session' })).getByRole('button', { name: 'Delete Session' }));
  const card = within(await screen.findByRole('region', { name: /^Up next/ }));
  expect(card.getByText('Push')).toHaveClass('suggested-day');
  expect(card.queryByText(/^Suggested:/)).not.toBeInTheDocument();
  expect(fake.sessions).toEqual([]);
});

it('after Change Day, Up next follows the re-pinned Turn', async () => {
  const fake = fakeTodayApi([ppl3()]);
  const logger = await loggedPush(fake, ['135', '5']);
  await userEvent.click(logger.getByRole('button', { name: 'Change Day…' }));
  await userEvent.selectOptions(logger.getByLabelText('Day'), 'Pull');
  await userEvent.click(logger.getByRole('button', { name: 'Change' }));
  await logger.findByRole('heading', { name: 'Pull' });

  const calls = fake.fetch.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`);
  const changed = calls.findLastIndex((c) => c.startsWith('PUT /wolog/api/sessions/'));
  await waitFor(() =>
    expect(fake.fetch.mock.calls.slice(changed + 1).map(([url]) => url)).toContain('/wolog/api/up-next'),
  );
});

// Last-time and prefill (spec §4.8, §5 Last-time card; LOG-7, LOG-2)

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localToday(d);
}

type FakeSessions = Parameters<typeof fakeTodayApi>[1];
type FakeLine = NonNullable<FakeSessions>[number]['lines'][number];
let seq = 500;
const set = (weight: string, reps: number, more: { warmup?: boolean; note?: string } = {}) => ({
  id: seq++,
  reps,
  weight,
  warmup: more.warmup ?? false,
  note: more.note ?? null,
});
const line = (name: string, sets: ReturnType<typeof set>[]): FakeLine => ({
  id: seq++,
  exercise: { id: seq++, name, retired: false },
  sets,
});
/** A past Session; by default on PPL's Push, the Day the tests log, so it counts as Last-time. */
const past = (date: string, lines: FakeLine[], day = { id: 100, name: 'Push' }) => ({
  id: seq++,
  date,
  routine: { id: 1, name: 'PPL' },
  day,
  turn_id: null,
  version: 1,
  lines,
});

const pull = { id: 101, name: 'Pull' };

function card(logger: ReturnType<typeof within>) {
  return within(logger.getByRole('region', { name: 'Last time' }));
}

it('every Line shows Last-time: the latest earlier Session on its Day with a Set of its Exercise, by Line, Warmups marked', async () => {
  fakeTodayApi(
    [ppl()],
    [
      past(daysAgo(9), [line('Bench Press', [set('100', 5)])]),
      past(daysAgo(3), [
        line('Bench Press', [set('95', 8, { warmup: true }), set('135', 5)]),
        line('Rows', [set('95', 10)]),
        line('Bench Press', [set('115', 10)]),
      ]),
      past(daysAgo(1), [line('Rows', [set('100', 10)]), line('Bench Press', [])]),
    ],
  );
  const logger = await startPush();

  const bench = card(logger);
  expect(await bench.findByText('3 days ago')).toBeInTheDocument();
  expect(bench.getByText(shownDate(daysAgo(3)))).toBeInTheDocument();
  const lines = bench.getAllByRole('list');
  expect(lines.map((l) => within(l).getAllByRole('listitem').map((li) => li.textContent))).toEqual([
    ['95 × 8 Warmup', '135 × 5'],
    ['115 × 10'],
  ]);
  expect(within(lines[0]!).getAllByRole('listitem')[0]).toHaveClass('warmup');
  // Not the Routine or Day it came from.
  expect(logger.getByRole('region', { name: 'Last time' })).not.toHaveTextContent(/PPL|Push/);

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  expect(await card(logger).findByText('No earlier Sets')).toBeInTheDocument();
});

it('a saved Set’s outline is green when up on Last-time, salmon when down, plain when the same', async () => {
  fakeTodayApi(
    [ppl()],
    [past(daysAgo(3), [line('Bench Press', [set('45', 10, { warmup: true }), set('135', 5), set('135', 5), set('135', 5), set('135', 5)])])],
  );
  const logger = await startPush();
  expect(await card(logger).findByText('3 days ago')).toBeInTheDocument();

  const saves: [string, string, boolean][] = [
    ['45', '10', true], // the same as Last-time's Warmup
    ['140', '5', false], // more Weight
    ['135', '4', false], // fewer Reps
    ['140', '3', false], // more Weight, fewer Reps: Weight decides
    ['135', '5', false], // the same
    ['135', '5', false], // no counterpart in Last-time
  ];
  for (const [i, [weight, reps, warmup]] of saves.entries()) {
    await fill(logger, weight, reps);
    if (warmup) await userEvent.click(logger.getByRole('button', { name: 'Working' }));
    await userEvent.click(logger.getByRole('button', { name: `Save Set ${i + 1}` }));
    await logger.findByRole('button', { name: `Save Set ${i + 2}` });
  }

  const chips = within(logger.getByRole('list', { name: 'Today’s Sets' })).getAllByRole('button');
  expect(chips.map((c) => [...c.classList].filter((k) => k === 'up' || k === 'down'))).toEqual([[], ['up'], ['down'], ['up'], [], []]);
  expect(chips.map((c) => c.textContent)).toEqual([
    '45 × 10 Warmup',
    '140 × 5 Up on last time',
    '135 × 4 Down on last time',
    '140 × 3 Up on last time',
    '135 × 5',
    '135 × 5',
  ]);
});

it('every Line of the same Exercise shows the same Last-time', async () => {
  fakeTodayApi(
    [{ ...ppl(), lines: { Push: ['Bench Press', 'Dips', 'Bench Press'] } }],
    [past(daysAgo(2), [line('Bench Press', [set('135', 5)])])],
  );
  const logger = await startPush();
  expect(await card(logger).findByText('2 days ago')).toBeInTheDocument();
  const first = logger.getByRole('region', { name: 'Last time' }).textContent;

  await userEvent.click(logger.getAllByRole('button', { name: /^Bench Press/ })[1]!);
  expect(await card(logger).findByText('2 days ago')).toBeInTheDocument();
  expect(logger.getByRole('region', { name: 'Last time' }).textContent).toBe(first);
});

it('with nothing earlier the card says so quietly, and the inputs start empty', async () => {
  fakeTodayApi([ppl()]);
  const logger = await startPush();

  expect(await card(logger).findByText('No earlier Sets')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('');
  expect(logger.getByLabelText('Reps')).toHaveValue('');
});

it('today’s own Session is not Last-time; its Line prefills from its previous Set', async () => {
  fakeTodayApi([ppl()], [{ ...past(localToday(), [line('Rows', [set('95', 10)])]), routine: { id: 1, name: 'PPL' }, day: { id: 101, name: 'Pull' } }]);
  renderToday();
  const logger = within(await screen.findByRole('region', { name: 'Logger' }));

  expect(await card(logger).findByText('No earlier Sets')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('95');
  expect(logger.getByLabelText('Reps')).toHaveValue('10');
});

it('Notes collapse to a dot per Set with a count; tapping the card expands and collapses them', async () => {
  fakeTodayApi(
    [ppl()],
    [past(daysAgo(4), [line('Bench Press', [set('135', 5, { note: 'grindy' }), set('135', 5), set('135', 4, { note: 'failed rep 5' })])])],
  );
  const logger = await startPush();
  const region = await logger.findByRole('region', { name: 'Last time' });
  const toggle = await within(region).findByRole('button', { name: /2 Notes/ });
  expect(toggle).toHaveTextContent('· 2 Notes');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(within(region).queryByText('grindy')).not.toBeInTheDocument();
  expect(within(region).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    '135 × 5• Note',
    '135 × 5',
    '135 × 4• Note',
  ]);

  await userEvent.click(region);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(within(region).getByText('grindy')).toBeInTheDocument();
  expect(within(region).getByText('failed rep 5')).toBeInTheDocument();

  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(within(region).queryByText('grindy')).not.toBeInTheDocument();
});

it('a new Set prefills from Last-time’s first Working Set, then from the Line’s previous Set', async () => {
  fakeTodayApi(
    [ppl()],
    [past(daysAgo(3), [line('Bench Press', [set('95', 8, { warmup: true }), set('135', 5), set('140', 3)])])],
  );
  const logger = await startPush();
  await card(logger).findByText('3 days ago');

  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('135');
  expect(logger.getByLabelText('Reps')).toHaveValue('5');
  expect(logger.getByRole('button', { name: 'Working' })).toHaveAttribute('aria-pressed', 'false');
  expect(logger.getByLabelText('Note')).toHaveValue('');

  await fill(logger, '145', '4');
  await userEvent.click(logger.getByRole('button', { name: 'Working' }));
  await userEvent.type(logger.getByLabelText('Note'), 'heavy');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });

  // The Line's previous Set, with the mark back to Working and no Note.
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('145');
  expect(logger.getByLabelText('Reps')).toHaveValue('4');
  expect(logger.getByRole('button', { name: 'Working' })).toHaveAttribute('aria-pressed', 'false');
  expect(logger.getByLabelText('Note')).toHaveValue('');

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  await userEvent.click(logger.getByRole('button', { name: 'Previous Line' }));
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('145');
  expect(logger.getByLabelText('Reps')).toHaveValue('4');
});

it('with only Warmups last time, the prefill is its first Set', async () => {
  fakeTodayApi([ppl()], [past(daysAgo(3), [line('Bench Press', [set('45', 10, { warmup: true }), set('95', 8, { warmup: true })])])]);
  const logger = await startPush();
  await card(logger).findByText('3 days ago');

  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('45');
  expect(logger.getByLabelText('Reps')).toHaveValue('10');
});

it('a Line added by name before the first Set shows that Exercise’s Last-time', async () => {
  fakeTodayApi([ppl()], [past(daysAgo(5), [line('Squat', [set('225', 5)])])]);
  const logger = await startPush();
  await userEvent.click(logger.getByRole('button', { name: '+ Line' }));
  await userEvent.type(logger.getByLabelText('Exercise'), 'squat');
  await userEvent.click(logger.getByRole('button', { name: 'Add' }));

  expect(await card(logger).findByText('5 days ago')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('225');
});

it('a Session on an earlier date shows Last-time from before that date', async () => {
  fakeTodayApi(
    [ppl()],
    [
      past(daysAgo(6), [line('Rows', [set('80', 10)])], pull),
      past(daysAgo(5), [line('Rows', [set('85', 10)])]), // on Push: not this Day
      past(daysAgo(4), [line('Rows', [set('90', 10)])], pull),
      past(daysAgo(2), [line('Rows', [set('100', 10)])], pull),
    ],
  );
  const logger = await startPush();
  fireEvent.change(logger.getByLabelText('Date'), { target: { value: daysAgo(4) } });
  expect(await screen.findByRole('heading', { name: 'Pull' })).toBeInTheDocument();

  const opened = within(screen.getByRole('region', { name: 'Logger' }));
  expect(await card(opened).findByText('80 × 10')).toBeInTheDocument();
  expect(card(opened).getByText('2 days ago')).toBeInTheDocument();
});

it('Last-time comes only from earlier Sessions on the same Day of the same Routine', async () => {
  fakeTodayApi(
    [ppl(), ul()],
    [
      past(daysAgo(5), [line('Bench Press', [set('135', 5)])]),
      past(daysAgo(2), [line('Bench Press', [set('200', 5)]), line('Dips', [set('25', 8)])], pull),
      { ...past(daysAgo(1), [line('Bench Press', [set('300', 5)])], { id: 200, name: 'Upper' }), routine: { id: 2, name: 'Upper Lower' } },
    ],
  );
  const logger = await startPush();

  // Push compares with Push, though Pull and another Routine are more recent.
  const bench = card(logger);
  expect(await bench.findByText('5 days ago')).toBeInTheDocument();
  expect(bench.getByText('135 × 5')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('135');
  await fill(logger, '140', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(within(logger.getByRole('list', { name: 'Today’s Sets' })).getByRole('button')).toHaveClass('up');

  // Dips were only ever done on Pull: nothing earlier on Push, no prefill, no outline.
  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  expect(await card(logger).findByText('No earlier Sets')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('');
  expect(logger.getByLabelText('Reps')).toHaveValue('');
  await fill(logger, '25', '8');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  const dip = within(logger.getByRole('list', { name: 'Today’s Sets' })).getByRole('button');
  expect([...dip.classList].filter((k) => k === 'up' || k === 'down')).toEqual([]);
});

it('after Change Day, Last-time and the outlines follow the new Day', async () => {
  const fake = fakeTodayApi(
    [ppl3()],
    [
      past(daysAgo(3), [line('Bench Press', [set('100', 5)])]),
      past(daysAgo(2), [line('Bench Press', [set('150', 5)])], { id: 150, name: 'Arms' }),
    ],
  );
  const logger = await startPush();
  expect(await card(logger).findByText('3 days ago')).toBeInTheDocument();
  await fill(logger, '135', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(fake.sessions).toHaveLength(3);
  const chip = () => within(logger.getByRole('list', { name: 'Today’s Sets' })).getByRole('button');
  expect(chip()).toHaveClass('up');

  await userEvent.click(logger.getByRole('button', { name: 'Change Day…' }));
  await userEvent.selectOptions(logger.getByLabelText('Day'), 'Arms');
  await userEvent.click(logger.getByRole('button', { name: 'Change' }));
  await logger.findByRole('heading', { name: 'Arms' });
  expect(await card(logger).findByText('2 days ago')).toBeInTheDocument();
  expect(chip()).toHaveClass('down');
});

it('a Last-time that failed to load is asked again when the Line is opened again', async () => {
  const { fetch } = fakeTodayApi([ppl()], [past(daysAgo(3), [line('Bench Press', [set('135', 5)])])]);
  const real = fetch.getMockImplementation()!;
  let failures = 1;
  fetch.mockImplementation((url: string, init?: RequestInit) =>
    url.includes('last-time') && failures-- > 0 ? Promise.resolve(new Response('', { status: 500 })) : real(url, init),
  );
  const logger = await startPush();
  expect(await card(logger).findByText('Last time couldn’t be loaded.')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('');

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  await userEvent.click(logger.getByRole('button', { name: 'Previous Line' }));
  expect(await card(logger).findByText('3 days ago')).toBeInTheDocument();
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('135');
});

it('after Remove Line, the Line taking its place shows its own prefill', async () => {
  fakeTodayApi([ppl()], [past(daysAgo(3), [line('Dips', [set('25', 8)])])]);
  const logger = await startPush();
  await card(logger).findByText('No earlier Sets');
  await fill(logger, '135', '5');

  await userEvent.click(logger.getByRole('button', { name: 'Remove Line' }));
  expect(await logger.findByRole('heading', { name: 'Dips' })).toBeInTheDocument();
  await card(logger).findByText('3 days ago');
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('25');
  expect(logger.getByLabelText('Reps')).toHaveValue('8');
});

// Backfill and the Skip gap (spec §4.4; TDY-4)

const pushOn = (date: string) => ({
  id: seq++,
  date,
  routine: { id: 1, name: 'PPL' },
  day: { id: 100, name: 'Push' },
  turn_id: 100,
  version: 1,
  lines: [line('Bench Press', [set('135', 5)])],
});

it('a past date before the latest Session pre-selects as of that date, and saving it leaves Up next', async () => {
  const { sessions } = fakeTodayApi([{ ...ppl(), turns: ['Push', 'Pull', 'Legs'], lines: { ...ppl().lines, Legs: ['Squat'] } }], [pushOn(daysAgo(3))]);
  renderToday();
  expect(await screen.findByText('Pull', { selector: '.suggested-day' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Start Pull' }));
  const opened = within(await screen.findByRole('region', { name: 'Logger' }));

  // The logger is a new screen for the new date.
  fireEvent.change(opened.getByLabelText('Date'), { target: { value: daysAgo(5) } });
  await waitFor(() => expect(screen.getByLabelText('Date')).toHaveValue(daysAgo(5)));
  const logger = within(screen.getByRole('region', { name: 'Logger' }));
  // Nothing before that date: the first Turn.
  expect(await logger.findByRole('heading', { name: 'Push' })).toBeInTheDocument();
  await fill(logger, '100', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(sessions.find((s) => s.date === daysAgo(5))?.day.name).toBe('Push');

  await userEvent.click(logger.getByRole('button', { name: 'Back to today' }));
  expect(await screen.findByText('Pull', { selector: '.suggested-day' })).toBeInTheDocument();
});

it('a picked Day stays picked when the date changes', async () => {
  fakeTodayApi([{ ...ppl(), turns: ['Push', 'Pull', 'Legs'], lines: { ...ppl().lines, Legs: ['Squat'] } }], [pushOn(daysAgo(3))]);
  renderToday();
  await userEvent.click(await screen.findByRole('button', { name: 'Pick another Day' }));
  await userEvent.click(within(screen.getByRole('group', { name: 'Days on the rotation' })).getByRole('button', { name: 'Legs' }));
  await userEvent.click(screen.getByRole('button', { name: 'Start Legs' }));
  const opened = within(await screen.findByRole('region', { name: 'Logger' }));

  // The logger is a new screen for the new date.
  fireEvent.change(opened.getByLabelText('Date'), { target: { value: daysAgo(5) } });
  await waitFor(() => expect(screen.getByLabelText('Date')).toHaveValue(daysAgo(5)));
  const logger = within(screen.getByRole('region', { name: 'Logger' }));
  expect(await logger.findByText('Suggested: Push')).toBeInTheDocument();
  expect(logger.getByRole('heading', { name: 'Legs' })).toBeInTheDocument();
});

it('a new Session in the Skip gap is refused, saying why, and keeps the inputs', async () => {
  const { sessions } = fakeTodayApi([{ ...ppl(), skips: [{ id: 1, date: daysAgo(2), turn: 0 }] }]);
  renderToday();
  await userEvent.click(await screen.findByRole('button', { name: 'Start Pull' }));
  const opened = within(await screen.findByRole('region', { name: 'Logger' }));
  fireEvent.change(opened.getByLabelText('Date'), { target: { value: daysAgo(4) } });
  await waitFor(() => expect(screen.getByLabelText('Date')).toHaveValue(daysAgo(4)));
  const logger = within(screen.getByRole('region', { name: 'Logger' }));
  expect(await logger.findByRole('heading', { name: 'Push' })).toBeInTheDocument();

  await fill(logger, '100', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('falls among the Skips of “PPL”');
  expect(sessions).toEqual([]);
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('100');
});

it('Lines added by name stay when a new date brings another Day', async () => {
  fakeTodayApi([{ ...ppl(), turns: ['Push', 'Pull', 'Legs'], lines: { ...ppl().lines, Legs: ['Squat'] } }], [pushOn(daysAgo(3))]);
  renderToday();
  await userEvent.click(await screen.findByRole('button', { name: 'Start Pull' }));
  const opened = within(await screen.findByRole('region', { name: 'Logger' }));
  await userEvent.click(opened.getByRole('button', { name: '+ Line' }));
  await userEvent.type(opened.getByLabelText('Exercise'), 'Curls');
  await userEvent.click(opened.getByRole('button', { name: 'Add' }));

  fireEvent.change(opened.getByLabelText('Date'), { target: { value: daysAgo(5) } });
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Push' })).toBeInTheDocument());
  const strip = within(screen.getByRole('navigation', { name: 'Lines' }));
  expect(strip.getAllByRole('button').map((b) => b.textContent)).toEqual(['Bench Press 0', 'Dips 0', 'Curls 0', '+ Line']);
});

it('a Line shows its Target and counts Working Sets against it; extra Lines have none', async () => {
  const routine = ppl();
  routine.targets = { Push: [{ steps: [{ sets: 3, reps_min: 8, reps_max: 10, weight: '135' }] }] };
  fakeTodayApi([routine]);
  const logger = await startPush();

  expect(logger.getByText(/^Target 3 × 8–10 @ 135/)).toHaveTextContent('Target 3 × 8–10 @ 135 · 0 of 3 Working Sets');
  await userEvent.click(logger.getByRole('button', { name: 'Working' }));
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  // A Warmup doesn't count; the Target came with the Snapshot.
  expect(logger.getByText(/^Target/)).toHaveTextContent('0 of 3 Working Sets');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 2' }));
  await logger.findByRole('button', { name: 'Save Set 3' });
  expect(logger.getByText(/^Target/)).toHaveTextContent('1 of 3 Working Sets');

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  expect(logger.getByRole('heading', { name: 'Dips' })).toBeInTheDocument();
  expect(logger.queryByText(/^Target/)).not.toBeInTheDocument();
});

it('with a Target, the first Set prefills its fewest Reps and its Weight over Last-time', async () => {
  const routine = ppl();
  routine.targets = { Push: [{ steps: [{ sets: null, reps_min: 8, reps_max: 10, weight: '135' }] }] };
  fakeTodayApi([routine], [past(daysAgo(3), [line('Bench Press', [set('125', 6)])])]);
  const logger = await startPush();
  await card(logger).findByText('3 days ago');

  expect(logger.getByText(/^Target/)).toHaveTextContent(/^Target 8–10 @ 135$/);
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('135');
  expect(logger.getByLabelText('Reps')).toHaveValue('8');

  await fill(logger, '140', '9');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  // Then the Line's previous Set, as without a Target.
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('140');
  expect(logger.getByLabelText('Reps')).toHaveValue('9');
});

it('a Target with no Weight takes the Weight from Last-time, or leaves it empty', async () => {
  const routine = ppl();
  routine.targets = { Push: [{ steps: [{ sets: 3, reps_min: 5, reps_max: 5, weight: null }] }, { steps: [{ sets: null, reps_min: 12, reps_max: 12, weight: null }] }] };
  fakeTodayApi([routine], [past(daysAgo(3), [line('Bench Press', [set('125', 6)])])]);
  const logger = await startPush();
  await card(logger).findByText('3 days ago');

  expect(logger.getByText(/^Target/)).toHaveTextContent('Target 3 × 5 · 0 of 3 Working Sets');
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('125');
  expect(logger.getByLabelText('Reps')).toHaveValue('5');

  await userEvent.click(logger.getByRole('button', { name: 'Next Line' }));
  await card(logger).findByText('No earlier Sets');
  expect(logger.getByLabelText('Weight (lb)')).toHaveValue('');
  expect(logger.getByLabelText('Reps')).toHaveValue('12');
});


/** Arms: Squat, then a Circuit of Pushdown (3 Sets), Curl (4 Sets) and Lateral raise (no Sets count). */
const arms = (): FakeRoutine => ({
  id: 1,
  name: 'Upper',
  engaged: true,
  turns: ['Arms'],
  skips: [],
  lines: { Arms: ['Squat', 'Pushdown', 'Curl', 'Lateral raise'] },
  targets: {
    Arms: [
      null,
      { steps: [{ sets: 3, reps_min: 10, reps_max: 10, weight: '50' }] },
      { steps: [{ sets: 4, reps_min: 10, reps_max: 10, weight: '30' }] },
      { steps: [{ sets: null, reps_min: 12, reps_max: 12, weight: '15' }] },
    ],
  },
  circuits: { Arms: [false, false, true, true] },
});

async function startArms() {
  renderToday();
  await userEvent.click(await screen.findByRole('button', { name: 'Start Arms' }));
  return within(await screen.findByRole('region', { name: 'Logger' }));
}

const heading = (logger: ReturnType<typeof within>) => logger.getByRole('heading', { level: 3 }).textContent;

it('a Circuit’s Lines are marked in the strip, and its Lines show the round', async () => {
  fakeTodayApi([arms()]);
  const logger = await startArms();

  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  expect(strip.getAllByRole('button').map((b) => b.className)).toEqual([
    'chip',
    'chip in-circuit circuit-start',
    'chip in-circuit circuit-middle',
    'chip in-circuit circuit-end',
    'chip add',
  ]);
  expect(logger.queryByText(/^Circuit · Round/)).not.toBeInTheDocument();
  await userEvent.click(strip.getByRole('button', { name: /^Pushdown/ }));
  expect(logger.getByText(/^Circuit · Round/)).toHaveTextContent('Circuit · Round 1 of 4');
});

it('in a Circuit, a Working Set goes on to the next Line with room, wrapping; a Warmup stays', async () => {
  const { sessions } = fakeTodayApi([arms()]);
  const logger = await startArms();
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await userEvent.click(strip.getByRole('button', { name: /^Pushdown/ }));
  const saved = () => sessions[0]?.lines.reduce((n, l) => n + l.sets.length, 0) ?? 0;

  await fill(logger, '50', '10');
  await userEvent.click(logger.getByRole('button', { name: 'Working' }));
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(heading(logger)).toBe('Pushdown'); // a Warmup doesn't advance
  expect(sessions[0]!.lines.map((l) => l.joined)).toEqual([false, false, true, true]);

  const save = async (set: number) => {
    const before = saved();
    await userEvent.click(logger.getByRole('button', { name: `Save Set ${set}` }));
    await waitFor(() => expect(saved()).toBe(before + 1));
    await waitFor(() => expect(logger.getByRole('button', { name: /^Save Set/ })).toBeEnabled());
  };
  await save(2);
  expect(heading(logger)).toBe('Curl');
  await save(1);
  expect(heading(logger)).toBe('Lateral raise');
  await save(1);
  expect(heading(logger)).toBe('Pushdown');
  expect(logger.getByText(/^Circuit · Round/)).toHaveTextContent('Round 2 of 4');

  // Round 2 and 3; then Pushdown (3 Working Sets) is full and drops out.
  for (const [line, set] of [['Pushdown', 3], ['Curl', 2], ['Lateral raise', 2], ['Pushdown', 4], ['Curl', 3]] as const) {
    expect(heading(logger)).toBe(line);
    await save(set);
  }
  expect(heading(logger)).toBe('Lateral raise');
  await save(3);
  expect(heading(logger)).toBe('Curl');
});

it('a Line can still be picked by hand out of the round', async () => {
  fakeTodayApi([arms()]);
  const logger = await startArms();
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await userEvent.click(strip.getByRole('button', { name: /^Lateral raise/ }));
  await fill(logger, '15', '12');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await waitFor(() => expect(heading(logger)).toBe('Pushdown'));
  await userEvent.click(strip.getByRole('button', { name: /^Squat/ }));
  await fill(logger, '225', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await logger.findByRole('button', { name: 'Save Set 2' });
  expect(heading(logger)).toBe('Squat'); // in no Circuit: it stays
});

it('Circuits can be made and split before the first Set and on a Session, never touching the Day', async () => {
  const { fetch, sessions, routines } = fakeTodayApi([arms()]);
  const logger = await startArms();

  // Before the first Set: Squat joins Pushdown's Circuit, and the first save sends it.
  await userEvent.click(logger.getByRole('button', { name: 'Circuit with Pushdown' }));
  expect(logger.getByText(/^Circuit · Round/)).toBeInTheDocument();
  await fill(logger, '225', '5');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await waitFor(() => expect(heading(logger)).toBe('Pushdown'));
  const first = JSON.parse(writes(fetch)[0]![1]!.body as string) as { lines: { joined: boolean }[] };
  expect(first.lines.map((l) => l.joined)).toEqual([false, true, true, true]);

  // On the Session: split Curl from Lateral raise.
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await userEvent.click(strip.getByRole('button', { name: /^Curl/ }));
  await userEvent.click(logger.getByRole('button', { name: 'Split from Lateral raise' }));
  await logger.findByRole('button', { name: 'Circuit with Lateral raise' });
  expect(lastWrite(fetch).body.lines.map((l) => (l as { joined?: boolean }).joined)).toEqual([false, true, true, false]);
  expect(sessions[0]!.lines.map((l) => l.joined)).toEqual([false, true, true, false]);
  expect(routines[0]!.circuits!.Arms).toEqual([false, false, true, true]);
});

it('removing a Line closes the gap in its Circuit', async () => {
  const { fetch } = fakeTodayApi([arms()]);
  const logger = await startArms();
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await userEvent.click(strip.getByRole('button', { name: /^Curl/ }));
  await userEvent.click(logger.getByRole('button', { name: 'Remove Line' }));
  await userEvent.click(strip.getByRole('button', { name: /^Pushdown/ }));
  await fill(logger, '50', '10');
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 1' }));
  await waitFor(() => expect(heading(logger)).toBe('Lateral raise'));
  const first = JSON.parse(writes(fetch)[0]![1]!.body as string) as { lines: { joined: boolean }[] };
  expect(first.lines.map((l) => l.joined)).toEqual([false, false, true]);
});

const REST_PAUSE = 'Last set: 6–8 reps, rest 3s, 3–4 reps, rest 3s, 1–2 reps';

it('a Line shows its Cue on every visit, including each round of a Circuit; extra Lines have none', async () => {
  const routine = arms();
  routine.cues = { Arms: [null, REST_PAUSE, null, null] };
  fakeTodayApi([routine]);
  const logger = await startArms();
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  const cue = () => logger.queryByRole('button', { name: /^Cue:/ });

  expect(cue()).not.toBeInTheDocument();
  await userEvent.click(strip.getByRole('button', { name: /^Pushdown/ }));
  expect(cue()).toHaveTextContent(`Cue: ${REST_PAUSE}`);

  // Round 1 goes on to Curl, which has none, then Lateral raise; round 2 comes back to Pushdown.
  for (const line of ['Pushdown', 'Curl', 'Lateral raise']) {
    expect(heading(logger)).toBe(line);
    await userEvent.click(logger.getByRole('button', { name: /^Save Set/ }));
    await waitFor(() => expect(heading(logger)).not.toBe(line));
    if (line === 'Pushdown') expect(cue()).not.toBeInTheDocument();
  }
  expect(heading(logger)).toBe('Pushdown');
  expect(cue()).toHaveTextContent(REST_PAUSE); // the Session's copy

  await userEvent.click(logger.getByRole('button', { name: '+ Line' }));
  await userEvent.type(logger.getByLabelText('Exercise'), 'Dip');
  await userEvent.click(logger.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(heading(logger)).toBe('Dip'));
  expect(cue()).not.toBeInTheDocument();
});

it('a Cue is cut short until tapped, and tapping again cuts it again', async () => {
  const routine = arms();
  routine.cues = { Arms: ['Brace\nDrive through the floor'] };
  fakeTodayApi([routine]);
  const logger = await startArms();
  const cue = logger.getByRole('button', { name: /^Cue:/ });
  expect(cue).toHaveClass('clamped');
  expect(cue).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(cue);
  expect(cue).not.toHaveClass('clamped');
  expect(cue).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(cue);
  expect(cue).toHaveClass('clamped');
});

/** Push with one Line of Bench Press, planned as 2 × 12 @ 30, then 1 × 6–8 @ 50. */
const stepped = (): FakeRoutine => ({
  ...ppl(),
  lines: { Push: ['Bench Press'], Pull: ['Rows'] },
  targets: {
    Push: [
      {
        steps: [
          { sets: 2, reps_min: 12, reps_max: 12, weight: '30' },
          { sets: 1, reps_min: 6, reps_max: 8, weight: '50' },
        ],
      },
    ],
  },
});

async function saveAndWait(logger: ReturnType<typeof within>, n: number) {
  await userEvent.click(logger.getByRole('button', { name: `Save Set ${n}` }));
  await logger.findByRole('button', { name: `Save Set ${n + 1}` });
}

it('a Target in steps marks the step the next Working Set is in, and counts against all its Sets', async () => {
  fakeTodayApi([stepped()]);
  const logger = await startPush();
  const target = () => logger.getByText(/^Target/);
  const current = () => target().querySelector('[aria-current="step"]')?.textContent;

  expect(target()).toHaveTextContent('Target 2 × 12 @ 30, 1 × 6–8 @ 50 · 0 of 3 Working Sets');
  expect(current()).toBe('2 × 12 @ 30');

  // A Warmup doesn't count towards the steps.
  await userEvent.click(logger.getByRole('button', { name: 'Working' }));
  await saveAndWait(logger, 1);
  expect(current()).toBe('2 × 12 @ 30');
  await saveAndWait(logger, 2);
  await saveAndWait(logger, 3);
  expect(target()).toHaveTextContent('· 2 of 3 Working Sets');
  expect(current()).toBe('1 × 6–8 @ 50');
  await saveAndWait(logger, 4);
  // Past the plan, the last step stays marked.
  expect(target()).toHaveTextContent('· 3 of 3 Working Sets');
  expect(current()).toBe('1 × 6–8 @ 50');
});

it('prefill follows the step: its first Set takes the step’s Reps and Weight, then the previous Set', async () => {
  fakeTodayApi([stepped()]);
  const logger = await startPush();
  const prefilled = () => [
    (logger.getByLabelText('Weight (lb)') as HTMLInputElement).value,
    (logger.getByLabelText('Reps') as HTMLInputElement).value,
  ];

  expect(prefilled()).toEqual(['30', '12']);
  await fill(logger, '35', '12');
  await saveAndWait(logger, 1);
  expect(prefilled()).toEqual(['35', '12']); // the previous Set, within the step
  await saveAndWait(logger, 2);
  expect(prefilled()).toEqual(['50', '6']); // the heavier step starts
  await fill(logger, '55', '7');
  await saveAndWait(logger, 3);
  expect(prefilled()).toEqual(['55', '7']);
});

it('in a Circuit, a Line with steps has room until all its steps’ Sets are done', async () => {
  const routine = arms();
  // Pushdown: 1 light Set then 1 heavy one (2 in all); Curl: 3 Sets.
  routine.targets = {
    Arms: [
      null,
      {
        steps: [
          { sets: 1, reps_min: 12, reps_max: 12, weight: '30' },
          { sets: 1, reps_min: 8, reps_max: 8, weight: '50' },
        ],
      },
      { steps: [{ sets: 3, reps_min: 10, reps_max: 10, weight: '30' }] },
      { steps: [{ sets: 3, reps_min: 12, reps_max: 12, weight: '15' }] },
    ],
  };
  const { sessions } = fakeTodayApi([routine]);
  const logger = await startArms();
  const strip = within(logger.getByRole('navigation', { name: 'Lines' }));
  await userEvent.click(strip.getByRole('button', { name: /^Pushdown/ }));
  expect(logger.getByText(/^Circuit · Round/)).toHaveTextContent('Round 1 of 3');

  const saved = () => sessions[0]?.lines.reduce((n, l) => n + l.sets.length, 0) ?? 0;
  const order: string[] = [];
  for (let i = 0; i < 7; i++) {
    order.push(heading(logger)!);
    const before = saved();
    await userEvent.click(logger.getByRole('button', { name: /^Save Set/ }));
    await waitFor(() => expect(saved()).toBe(before + 1));
    await waitFor(() => expect(logger.getByRole('button', { name: /^Save Set/ })).toBeEnabled());
  }
  // Pushdown drops out after its 2 Sets; Curl and Lateral raise go on to a third round.
  expect(order).toEqual(['Pushdown', 'Curl', 'Lateral raise', 'Pushdown', 'Curl', 'Lateral raise', 'Curl']);
});
