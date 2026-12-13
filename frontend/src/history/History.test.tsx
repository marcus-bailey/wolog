import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { AppRoutes } from '../App';
import { localToday, shownDate } from '../dates';
import { fakeTodayApi, type FakeRoutine } from '../today/fakeApi';

afterEach(() => vi.unstubAllGlobals());

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localToday(d);
}

const ppl = (): FakeRoutine => ({
  id: 1,
  name: 'PPL',
  engaged: true,
  turns: ['Push', 'Pull', 'Legs'],
  skips: [{ id: 900, date: daysAgo(5), turn: 0 }],
  lines: { Push: ['Bench Press'], Pull: ['Rows'], Legs: ['Squat'] },
});
const ul = (): FakeRoutine => ({
  id: 2,
  name: 'Upper Lower',
  engaged: false,
  turns: ['Upper', 'Lower'],
  skips: [{ id: 901, date: daysAgo(1), turn: 1 }],
});
const session = (id: number, date: string, routine: { id: number; name: string }, day: { id: number; name: string }) => ({
  id,
  date,
  routine,
  day,
  turn_id: day.id,
  version: 1,
  lines: [{ id: id + 1, exercise: { id: 9, name: 'Rows', retired: false }, sets: [{ id: id + 2, reps: 10, weight: '95', warmup: false, note: null }] }],
});

function renderHistory() {
  render(
    <MemoryRouter initialEntries={['/history']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

it('lists every Session and Skip across Routines, newest first; Skips read as passes', async () => {
  fakeTodayApi(
    [ppl(), ul()],
    [
      session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' }),
      session(20, daysAgo(2), { id: 2, name: 'Upper Lower' }, { id: 200, name: 'Upper' }),
    ],
  );
  renderHistory();

  const list = within(await screen.findByRole('list', { name: 'Sessions and Skips' }));
  expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    `${shownDate(daysAgo(1))}Skipped LowerUpper Lower`,
    `${shownDate(daysAgo(2))}UpperUpper Lower`,
    `${shownDate(daysAgo(3))}PullPPL`,
    `${shownDate(daysAgo(5))}Skipped PushPPL`,
  ]);
  // Sessions open; Skips are not Sessions and open nothing.
  expect(list.getAllByRole('link')).toHaveLength(2);
});

it('with nothing logged, says so', async () => {
  fakeTodayApi([{ ...ppl(), skips: [] }]);
  renderHistory();
  expect(await screen.findByText('No Sessions or Skips yet.')).toBeInTheDocument();
});

async function openAndEdit() {
  await userEvent.click(await screen.findByRole('link', { name: /Pull/ }));
  await userEvent.click(await screen.findByRole('link', { name: 'Edit' }));
}

it('tapping a Session opens a read-only page of it, with no way to change it there', async () => {
  const pull = session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' });
  pull.lines = [
    {
      id: 11,
      exercise: { id: 9, name: 'Rows', retired: false },
      target: { steps: [{ sets: 3, reps_min: 8, reps_max: 10, weight: '95' }] },
      sets: [
        { id: 12, reps: 10, weight: '45', warmup: true, note: null },
        { id: 13, reps: 8, weight: '95', warmup: false, note: 'grip slipped on the last rep' },
      ],
    },
    { id: 14, exercise: { id: 8, name: 'Curls', retired: false }, sets: [] },
  ] as typeof pull.lines;
  const { fetch } = fakeTodayApi([ppl()], [pull]);
  renderHistory();
  await userEvent.click(await screen.findByRole('link', { name: /Pull/ }));

  expect(await screen.findByRole('heading', { level: 1, name: 'Pull' })).toBeInTheDocument();
  expect(screen.getByText(shownDate(daysAgo(3)))).toBeInTheDocument();
  expect(screen.getByText('· 3 days ago')).toBeInTheDocument();
  expect(screen.getByText('PPL')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Logger' })).not.toBeInTheDocument();

  const lines = within(screen.getByRole('list', { name: 'Lines' }));
  expect(lines.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Rows', 'Curls']);
  expect(lines.getByText('Target 3 × 8–10 @ 95')).toBeInTheDocument();
  const sets = within(lines.getByRole('list', { name: 'Sets of Rows' }));
  expect(sets.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    '45 × 10 Warmup',
    '95 × 8grip slipped on the last rep',
  ]);
  expect(lines.getByText('No Sets')).toBeInTheDocument();

  // Read-only: the only controls are the way back and Edit, and nothing is written.
  expect(screen.queryAllByRole('button').filter((b) => !b.closest('.drawer, header'))).toEqual([]);
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(fetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toEqual([]);

  await userEvent.click(screen.getByRole('link', { name: '← History' }));
  expect(await screen.findByRole('list', { name: 'Sessions and Skips' })).toBeInTheDocument();
});

it('Edit opens the Session in the logger, where it can be edited', async () => {
  const { sessions } = fakeTodayApi([ppl()], [session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' })]);
  renderHistory();
  await openAndEdit();

  const logger = within(await screen.findByRole('region', { name: 'Logger' }));
  expect(logger.getByRole('heading', { name: 'Pull' })).toBeInTheDocument();
  expect(logger.getByText(shownDate(daysAgo(3)))).toBeInTheDocument();
  await userEvent.click(logger.getByRole('button', { name: 'Save Set 2' }));
  expect(await logger.findByRole('button', { name: 'Save Set 3' })).toBeInTheDocument();
  expect(sessions[0]!.lines[0]!.sets).toHaveLength(2);

  // Back to today leaves the past Session for Up next.
  await userEvent.click(logger.getByRole('button', { name: 'Back to today' }));
  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
});

it('deleting a Session opened from History comes back to a fresh Today', async () => {
  fakeTodayApi([ppl()], [session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' })]);
  renderHistory();
  await openAndEdit();
  const logger = within(await screen.findByRole('region', { name: 'Logger' }));
  await userEvent.click(logger.getByRole('button', { name: 'Delete Session…' }));
  await userEvent.click(logger.getByRole('button', { name: 'Delete Session' }));

  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Session deleted.');
});

it('a Session gone since History loaded says so, with the way back', async () => {
  const { sessions } = fakeTodayApi([ppl()], [session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' })]);
  renderHistory();
  const link = await screen.findByRole('link', { name: /Pull/ });
  sessions.splice(0); // deleted elsewhere
  await userEvent.click(link);

  expect(await screen.findByText(`There is no Session on ${shownDate(daysAgo(3))}.`)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '← History' })).toBeInTheDocument();
});

it('a Session gone before Edit is tapped says so in the logger and shows today', async () => {
  const { sessions } = fakeTodayApi([ppl()], [session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' })]);
  renderHistory();
  await userEvent.click(await screen.findByRole('link', { name: /Pull/ }));
  const edit = await screen.findByRole('link', { name: 'Edit' });
  sessions.splice(0); // deleted elsewhere
  await userEvent.click(edit);

  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(`There is no Session on ${shownDate(daysAgo(3))} any more.`);
});

it('a date that does not exist is ignored', async () => {
  fakeTodayApi([ppl()]);
  render(
    <MemoryRouter initialEntries={['/?on=2024-02-30']}>
      <AppRoutes />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('region', { name: /^Up next/ })).toBeInTheDocument();
});

it('a History link with a date that does not exist goes back to the list', async () => {
  fakeTodayApi([ppl()]);
  render(
    <MemoryRouter initialEntries={['/history/2024-02-30']}>
      <AppRoutes />
    </MemoryRouter>,
  );
  expect(await screen.findByRole('list', { name: 'Sessions and Skips' })).toBeInTheDocument();
});


it('a past Session brackets the Lines of each Circuit', async () => {
  const pull = session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' });
  const line = (id: number, name: string, joined: boolean) => ({
    id,
    exercise: { id, name, retired: false },
    joined,
    sets: [{ id: id + 100, reps: 10, weight: '20', warmup: false, note: null }],
  });
  pull.lines = [line(11, 'Rows', false), line(12, 'Curls', false), line(13, 'Pushdowns', true)];
  fakeTodayApi([ppl()], [pull]);
  renderHistory();
  await userEvent.click(await screen.findByRole('link', { name: /Pull/ }));

  const lines = within(await screen.findByRole('list', { name: 'Lines' }));
  const items = lines.getAllByRole('listitem').filter((li) => li.parentElement?.getAttribute('aria-label') === 'Lines');
  expect(items.map((li) => li.className)).toEqual(['', 'in-circuit circuit-start', 'in-circuit circuit-end']);
  expect(items[1]).toHaveTextContent(/^Circuit/);
});

it('a past Session shows each Line’s Cue', async () => {
  const pull = session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' });
  Object.assign(pull.lines[0]!, { cue: 'Squeeze at the top\nslow down' });
  fakeTodayApi([ppl()], [pull]);
  renderHistory();
  await userEvent.click(await screen.findByRole('link', { name: /Pull/ }));
  const lines = within(await screen.findByRole('list', { name: 'Lines' }));
  expect(lines.getByText(/^Squeeze at the top/)).toHaveTextContent('Squeeze at the top slow down');
});

it('a past Session shows a Target in steps', async () => {
  const pull = session(10, daysAgo(3), { id: 1, name: 'PPL' }, { id: 101, name: 'Pull' });
  Object.assign(pull.lines[0]!, {
    target: {
      steps: [
        { sets: 2, reps_min: 12, reps_max: 12, weight: '30' },
        { sets: 1, reps_min: 6, reps_max: 8, weight: '50' },
      ],
    },
  });
  fakeTodayApi([ppl()], [pull]);
  renderHistory();
  await userEvent.click(await screen.findByRole('link', { name: /Pull/ }));
  const lines = within(await screen.findByRole('list', { name: 'Lines' }));
  expect(lines.getByText('Target 2 × 12 @ 30, 1 × 6–8 @ 50')).toBeInTheDocument();
});
