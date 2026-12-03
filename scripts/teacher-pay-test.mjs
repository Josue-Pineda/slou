import assert from 'node:assert/strict';
const base = process.argv[2] ?? 'http://localhost:5173';
let cookie = '', passed = 0;
async function req(method, path, body, status = 200) {
  const r = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  const data = await r.json(); assert.equal(r.status, status, JSON.stringify(data)); return data;
}
const check = (label, value) => { assert.ok(value, label); console.log(`PASS ${++passed}: ${label}`); };
await req('POST', '/auth/dev', { email: 'admin@slou.test' });
const { today, tiers: general } = await req('GET', '/admin/finance/teachers');
const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
const rate = (people) => [...general].sort((a, b) => b.minPeople - a.minPeople).find((t) => t.minPeople <= people).rateCents;
const personal = [{ minPeople: 0, rateCents: 15000 }, { minPeople: 1, rateCents: 30000 }];
const t = await req('POST', '/admin/finance/teachers', { name: `Tarifa QA ${Date.now()}`, scheme: 'per_class_tiered', tiersFrom: today, tiers: personal });
let time = 0;
const record = (teacherId, date, people, rest = {}) => req('POST', '/admin/finance/classes', { teacherId, date, people, time: `${String(++time).padStart(2, '0')}:05`, ...rest });
const old = await record(t.id, yesterday, 0);
check('class before effective date uses general table', old.payCents === rate(0));
const empty = await record(t.id, today, 0), one = await record(t.id, today, 1), full = await record(t.id, today, 6);
check('teacher earns 150 with zero attendees', empty.payCents === 15000);
check('teacher earns 300 with one or more attendees', one.payCents === 30000 && full.payCents === 30000);
const other = await req('POST', '/admin/finance/teachers', { name: `General QA ${Date.now()}`, scheme: 'per_class_tiered' });
check('other teachers retain general table', (await record(other.id, today, 0)).payCents === rate(0));
const special = await record(t.id, today, 2, { payCents: 42500 });
check('explicit class amount still wins', special.payCents === 42500);
const cancelled = await record(t.id, today, 0, { cancelled: true });
check('cancelled classes remain unpaid', cancelled.payCents === 0);
const removed = await record(t.id, today, 0);
await req('POST', `/admin/finance/classes/${removed.id}/void`);
await req('POST', '/admin/finance/payments', { teacherId: t.id, date: today, amountCents: 10000, method: 'transfer', paidFrom: 'SLOU', note: 'Keep payment' });
await req('POST', '/admin/finance/extras', { teacherId: t.id, date: today, amountCents: 2700, concept: 'Keep manual extra' });
const paymentsBefore = await req('GET', `/admin/finance/payments?month=${today.slice(0, 7)}`);
await req('PATCH', `/admin/finance/teachers/${t.id}`, { tiersFrom: tomorrow, tiers: [{ minPeople: 0, rateCents: 50000 }] });
check('future rule does not apply today', (await record(t.id, today, 0)).payCents === 15000);
await req('PATCH', `/admin/finance/teachers/${t.id}`, { tiersFrom: today, tiers: [{ minPeople: 0, rateCents: 17500 }, { minPeople: 1, rateCents: 35000 }] });
const classes = await req('GET', `/admin/finance/classes?month=${today.slice(0, 7)}`);
check('dated salary change reprices existing automatic classes', classes.classes.find((x) => x.id === empty.id)?.payCents === 17500 && classes.classes.find((x) => x.id === one.id)?.payCents === 35000);
check('manual amount and cancellation survive repricing', classes.classes.find((x) => x.id === special.id)?.payCents === 42500 && classes.classes.find((x) => x.id === cancelled.id)?.payCents === 0);
const oldClasses = await req('GET', `/admin/finance/classes?month=${yesterday.slice(0, 7)}`);
check('classes before selected date retain their amount', oldClasses.classes.find((x) => x.id === old.id)?.payCents === rate(0));
assert.deepEqual(await req('GET', `/admin/finance/payments?month=${today.slice(0, 7)}`), paymentsBefore);
check('recorded payments are unchanged', true);
await req('POST', `/admin/finance/classes/${removed.id}/restore`);
check('restoring a voided automatic class uses its effective rate', (await req('GET', `/admin/finance/classes?month=${today.slice(0, 7)}`)).classes.find((x) => x.id === removed.id)?.payCents === 17500);
const teacher = (await req('GET', '/admin/finance/teachers')).teachers.find((x) => x.id === t.id);
const payroll = await req('GET', `/admin/finance/payroll?week=${today}`);
const row = payroll.teachers.find((x) => x.id === t.id);
check('manual extras remain intact', row.days.flatMap((d) => d.items).some((x) => x.kind === 'extra' && x.payCents === 2700 && x.note === 'Keep manual extra'));
check('payroll and teacher balance agree after recalculation', row.pendingCents + row.earlierCents - row.creditCents === teacher.owedCents);
const home = await req('GET', '/staff/home');
check('home uses the same recalculated payroll balances', home.finance.owed === (await req('GET', '/admin/finance/teachers')).teachers.filter((x) => x.active && x.owedCents > 0).reduce((sum, x) => sum + x.owedCents, 0));
// An older rule must not override a newer effective version.
await req('PATCH', `/admin/finance/teachers/${t.id}`, { tiersFrom: yesterday, tiers: [{ minPeople: 0, rateCents: 12345 }] });
const versioned = await req('GET', `/admin/finance/classes?month=${today.slice(0, 7)}`);
check('later effective rules win when backdating an earlier rule', versioned.classes.find((x) => x.id === empty.id)?.payCents === 17500);
check('other teachers are not repriced', versioned.classes.filter((x) => x.teacherId === other.id).every((x) => x.payCents === rate(0)));
await req('POST', `/admin/finance/classes/${special.id}/pay`, { payCents: null });
check('explicit reset uses personal rule for class date', (await req('GET', `/admin/finance/classes?month=${today.slice(0, 7)}`)).classes.find((x) => x.id === special.id)?.payCents === 35000);
for (const tiers of [[], [{ minPeople: 1, rateCents: 30000 }], [{ minPeople: 0, rateCents: -1 }], [{ minPeople: 0, rateCents: 1 }, { minPeople: 0, rateCents: 2 }]]) await req('PATCH', `/admin/finance/teachers/${t.id}`, { name: 'Should not change', tiersFrom: today, tiers }, 400);
await req('PATCH', `/admin/finance/teachers/${t.id}`, { tiers: personal, tiersFrom: '2026-02-30' }, 400);
check('invalid ranges and dates reject atomically', !(await req('GET', '/admin/finance/teachers')).teachers.some((x) => x.name === 'Should not change'));
await req('PATCH', `/admin/finance/teachers/${t.id}`, { tiers: null, tiersFrom: today });
check('can return to general table from selected date', (await record(t.id, today, 0)).payCents === rate(0));

// Two real planned classes straddle a month inside one Monday–Sunday week.
const year = Number(today.slice(0, 4)) + 1;
let inMonth = `${year}-04-01`;
if (new Date(inMonth).getUTCDay() === 1) inMonth = `${year}-05-01`;
const beforeMonth = new Date(Date.parse(inMonth) - 86400000).toISOString().slice(0, 10);
const month = inMonth.slice(0, 7);
const fixed = await req('POST', '/admin/finance/teachers', { name: `Sueldo QA ${Date.now()}`, scheme: 'weekly_fixed', rateCents: 56000 });
await req('PATCH', `/admin/finance/teachers/${t.id}`, { tiersFrom: inMonth, tiers: [{ minPeople: 0, rateCents: 51000 }, { minPeople: 3, rateCents: 62000 }] });
for (const date of [beforeMonth, inMonth]) {
  await req('POST', '/staff/classes/extra', { date, time: '00:42', teacherId: fixed.id });
}
const quote = (selectedMonth, week, edits = [], status = 200, extraParams = {}) => {
  const params = new URLSearchParams({ projection: selectedMonth, week, edits: JSON.stringify(edits), ...extraParams });
  return req('GET', `/admin/finance/payroll?${params}`, undefined, status);
};
const original = await quote(month, inMonth);
const planned = original.days.flatMap((d) => d.items).filter((i) => i.teacherId === fixed.id);
check('projection charges a weekly salary once across a calendar month boundary',
  planned.length === 2 && planned[0].date === beforeMonth && planned[0].cents === 56000 && planned[1].cents === 0);
const scenarioEdits = [
  { id: planned[0].id, teacherId: null, people: 0 },
  { id: `extra:${inMonth}:00:43`, date: inMonth, time: '00:43', teacherId: t.id, people: 3 },
];
const edited = await quote(month, inMonth, scenarioEdits);
check('removal and adding a class with dated attendance tiers update both totals',
  edited.totals.weekCents - original.totals.weekCents === 62000 &&
  edited.totals.monthCents - original.totals.monthCents === 56000 + 62000);
const swap = await quote(month, inMonth, [{ id: planned[1].id, teacherId: t.id, people: 0 }]);
check('reassigning a class uses the replacement teacher’s rule for that date',
  swap.days.flatMap((d) => d.items).find((i) => i.id === planned[1].id)?.cents === 51000);
const moved = await quote(month, inMonth, [{ id: planned[1].id, teacherId: t.id, people: 3, date: inMonth, time: '00:44' }]);
const movedSlot = moved.days.flatMap((d) => d.items).find((i) => i.id === planned[1].id);
check('planned classes can move freely to another time in the week',
  movedSlot?.time === '00:44' && movedSlot?.cents === 62000 && movedSlot?.movedFrom?.time === '00:42');
const swappedCells = await quote(month, inMonth, [
  { id: planned[0].id, teacherId: fixed.id, people: null, date: inMonth, time: '00:42' },
  { id: planned[1].id, teacherId: t.id, people: 3, date: beforeMonth, time: '00:42' },
]);
check('two planned classes can swap cells atomically in the same week',
  swappedCells.days.flatMap((d) => d.items).find((i) => i.id === planned[0].id)?.date === inMonth &&
  swappedCells.days.flatMap((d) => d.items).find((i) => i.id === planned[1].id)?.date === beforeMonth);
const replacedCell = await quote(month, inMonth, [
  { id: planned[1].id, teacherId: null, people: 0 },
  { id: `extra:${inMonth}:00:42`, date: inMonth, time: '00:42', teacherId: t.id, people: 3 },
]);
check('removing a planned class frees its cell for a new simulated class',
  replacedCell.days.flatMap((d) => d.items).find((i) => i.id === `extra:${inMonth}:00:42`)?.cents === 62000);
const defaultZero = await quote(month, inMonth, [{ id: planned[1].id, teacherId: t.id, people: null }], 200, { defaultPeople: '0' });
const defaultFull = await quote(month, inMonth, [{ id: planned[1].id, teacherId: t.id, people: null }], 200, { defaultPeople: '6' });
check('global defaultPeople controls simulated attendance for non-custom classes',
  defaultZero.days.flatMap((d) => d.items).find((i) => i.id === planned[1].id)?.cents === 51000 &&
  defaultFull.days.flatMap((d) => d.items).find((i) => i.id === planned[1].id)?.cents === 62000);
const simRates = [{ teacherId: t.id, scheme: 'per_class_flat', rateCents: 44400 }];
const withRate = await quote(month, inMonth, [{ id: planned[1].id, teacherId: t.id, people: null }], 200, { rates: JSON.stringify(simRates) });
check('simulated teacher pay overrides reprice without touching real teacher rules',
  withRate.days.flatMap((d) => d.items).find((i) => i.id === planned[1].id)?.cents === 44400 &&
  withRate.teachers.find((x) => x.id === t.id)?.simulatedPay === true &&
  (await req('GET', '/admin/finance/teachers')).teachers.find((x) => x.id === t.id)?.scheme === 'per_class_tiered');
await quote(month, inMonth, [{ id: planned[1].id, teacherId: t.id, people: 7 }], 400);
await quote(month, inMonth, [{ id: `extra:${inMonth}:00:42`, date: inMonth, time: '00:42', teacherId: t.id, people: 1 }], 400);

// Even when a class on today was already recorded in real payroll (or extras exist),
// the simulator stays purely schedule-driven and every class remains editable.
await req('POST', '/staff/classes/extra', { date: today, time: '00:45', teacherId: t.id });
await record(t.id, today, 4, { time: '00:45' });
const current = await quote(today.slice(0, 7), today);
const currentItems = current.days.flatMap((d) => d.items);
const todaySlot = currentItems.find((i) => i.date === today && i.time === '00:45');
check('simulator ignores recorded classes and extras so past classes are never locked',
  currentItems.every((i) => i.state === 'planned') &&
  !currentItems.some((i) => i.cents === 2700) &&
  !!todaySlot);
const editedToday = await quote(today.slice(0, 7), today, [{ id: todaySlot.id, teacherId: fixed.id, people: 6 }]);
check('a class that already passed and was recorded can still be reassigned freely in simulation',
  editedToday.days.flatMap((d) => d.items).find((i) => i.id === todaySlot.id)?.teacherId === fixed.id);
assert.deepEqual(await quote(month, inMonth), original);
assert.deepEqual(await req('GET', `/admin/finance/payments?month=${today.slice(0, 7)}`), paymentsBefore);
check('simulations leave the real calendar and payments intact', true);

const scenarioFields = { name: '  Cobertura de abril  ', date: inMonth, view: 'month', edits: { [original.start]: scenarioEdits } };
const saved = await req('POST', '/admin/finance/payroll', scenarioFields);
const simple = await req('POST', '/admin/finance/payroll', { ...scenarioFields, name: 'Horario original', edits: {} });
const loaded = await req('GET', `/admin/finance/payroll?scenarios=${saved.id}`);
assert.deepEqual(loaded.edits, scenarioFields.edits);
check('named scenarios retain their opened month and every saved edit',
  loaded.name === 'Cobertura de abril' && loaded.date === inMonth && loaded.view === 'month');
const withRatesSaved = await req('POST', '/admin/finance/payroll', {
  name: 'Tarifa plana simulada', date: inMonth, view: 'week',
  edits: { [original.start]: [{ id: planned[1].id, teacherId: t.id, people: null }] },
  rates: simRates, defaultPeople: 4,
});
const loadedRates = await req('GET', `/admin/finance/payroll?scenarios=${withRatesSaved.id}`);
check('saved scenarios persist simulated teacher pay overrides and defaultPeople',
  loadedRates.defaultPeople === 4 && loadedRates.rates?.[0]?.rateCents === 44400);
assert.equal((await req('GET', '/admin/finance/payroll?scenarios=')).scenarios.length, 3);
await req('POST', '/admin/finance/payroll', { ...scenarioFields, name: 'COBERTURA DE ABRIL' }, 409);
const updated = await req('POST', '/admin/finance/payroll', { ...scenarioFields, name: 'Cobertura y clase adicional', id: saved.id, version: saved.version });
check('a scenario can be updated and a stale save cannot overwrite it',
  updated.version === saved.version + 1 && (await req('POST', '/admin/finance/payroll', { ...scenarioFields, id: saved.id, version: saved.version }, 409)).error === 'payroll_scenario_conflict');
const compare = (selectedMonth = month, week = inMonth) => req('GET', `/admin/finance/payroll?projection=${selectedMonth}&week=${week}&compare=1`);
const compared = await compare();
assert.deepEqual(compared.baseline, original.totals);
assert.deepEqual(compared.scenarios.find((s) => s.id === updated.id).totals, edited.totals);
assert.deepEqual(compared.scenarios.find((s) => s.id === simple.id).totals, original.totals);
assert.deepEqual(compared.scenarios.find((s) => s.id === withRatesSaved.id).totals, withRate.totals);
assert.deepEqual(await quote(month, inMonth), original);
assert.deepEqual(await req('GET', `/admin/finance/payments?month=${today.slice(0, 7)}`), paymentsBefore);
check('comparison reprices saved scenarios including simulated rates without changing payroll', true);

const originalBreakdown = compared.scenarios.find((s) => s.id === simple.id).teachers;
const editedBreakdown = compared.scenarios.find((s) => s.id === updated.id).teachers;
const fixedBefore = originalBreakdown.find((teacher) => teacher.id === fixed.id);
const fixedAfter = editedBreakdown.find((teacher) => teacher.id === fixed.id);
const coverAfter = editedBreakdown.find((teacher) => teacher.id === t.id);
check('comparisons group priced classes by teacher and keep weekly and monthly boundaries',
  fixedBefore.weekCents === 56000 && fixedBefore.monthCents === 0 &&
  fixedAfter.weekCents === 56000 && fixedAfter.monthCents === 56000 &&
  !originalBreakdown.some((teacher) => teacher.id === t.id) && coverAfter.weekCents === 62000 && coverAfter.monthCents === 62000);
check('teacher totals reconcile with every compared scenario',
  compared.scenarios.every((scenario) => ['weekCents', 'monthCents'].every((period) =>
    scenario.teachers.reduce((sum, teacher) => sum + teacher[period], 0) === scenario.totals[period])));

await req('POST', '/staff/classes/extra', { date: inMonth, time: '00:43', teacherId: fixed.id });
const conflicts = await compare();
const params = new URLSearchParams({ projection: month, week: inMonth, allowStale: '1', edits: JSON.stringify(scenarioEdits) });
const resumed = await req('GET', `/admin/finance/payroll?${params}`);
check('a changed agenda skips conflicting edits while keeping the scenario and other edits',
  conflicts.scenarios.find((s) => s.id === updated.id).skipped === 1 && resumed.skipped[0] === scenarioEdits[1].id &&
  resumed.days.flatMap((d) => d.items).find((i) => i.id === planned[0].id)?.teacherId === null &&
  (await req('GET', `/admin/finance/payroll?scenarios=${saved.id}`)).edits[original.start].length === 2);

const staffEmail = `projection-staff-${Date.now()}@slou.test`;
await req('POST', '/admin/staff', { email: staffEmail });
cookie = '';
await req('GET', '/admin/finance/payroll?scenarios=', undefined, 401);
await req('POST', '/auth/dev', { email: staffEmail });
await req('GET', `/admin/finance/payroll?scenarios=${saved.id}`, undefined, 403);
await req('POST', '/admin/finance/payroll', scenarioFields, 403);
check('saved scenarios and scenario creation require an admin session', true);
console.log(`${passed} ALL PASSED`);
