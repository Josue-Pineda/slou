import assert from 'node:assert/strict';
const base = process.argv[2] ?? 'http://localhost:5218';
let passed = 0;
const check = (label, value) => { assert.ok(value, label); console.log(`PASS ${++passed}: ${label}`); };
function client() {
  let cookie = '';
  return async (method, path, body, status = 200) => {
    const r = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    const data = await r.json(); assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(data)}`); return data;
  };
}
const admin = client(), staff = client(), anon = client();
await admin('POST', '/auth/dev', { email: 'admin@slou.test' });
await admin('POST', '/admin/staff', { email: 'staff@slou.test' });
await staff('POST', '/auth/dev', { email: 'staff@slou.test' });
for (const kind of ['categories', 'accounts']) {
  await anon('PATCH', `/admin/finance/${kind}/missing`, { name: 'No' }, 401);
  await staff('PATCH', `/admin/finance/${kind}/missing`, { name: 'No' }, 403);
  await admin('PATCH', `/admin/finance/${kind}/missing`, { name: 'No' }, 404);
}
check('only admins can rename catalogs; unknown ids return 404', true);
const stamp = Date.now().toString(36), name = `Maestra QA ${stamp}`;
const teacher = await admin('POST', '/admin/finance/teachers', { name, scheme: 'per_class_flat', rateCents: 25000 });
const board = await admin('GET', '/admin/finance/payroll');
const date = board.today, period = date.slice(0, 7);
const recorded = await admin('POST', '/admin/finance/classes', { teacherId: teacher.id, date, time: '05:00', people: 2 });
await admin('PATCH', `/admin/finance/teachers/${teacher.id}`, { name: `${name} editada`, rateCents: 30000 });
const history = await admin('GET', `/admin/finance/classes?month=${period}`);
check('teacher rename preserves class identity and historical pay', history.classes.some((x) => x.id === recorded.id && x.teacher === `${name} editada` && x.payCents === 25000));
await admin('PATCH', `/admin/finance/teachers/${teacher.id}`, { active: false });
check('inactive teacher stays in management history', (await admin('GET', '/admin/finance/teachers')).teachers.some((x) => x.id === teacher.id && x.active === 0));
await admin('PATCH', `/admin/finance/teachers/${teacher.id}`, { active: true });
for (const kind of ['categories', 'accounts']) {
  const old = `${kind} ${stamp}`, renamed = `${old} nuevo`;
  const entry = await admin('POST', `/admin/finance/${kind}`, { name: old });
  const body = { category: kind === 'categories' ? old : `qa-category-${stamp}`, paidFrom: kind === 'accounts' ? old : `qa-account-${stamp}`, period, amountCents: 12345, concept: `${kind} QA` };
  const expense = await admin('POST', '/admin/finance/expenses', body);
  let payment;
  if (kind === 'accounts') payment = await admin('POST', '/admin/finance/payments', { teacherId: teacher.id, date, amountCents: 7890, method: 'transfer', paidFrom: old });
  await admin('PATCH', `/admin/finance/${kind}/${entry.id}`, { name: renamed });
  let catalogs = await admin('GET', '/admin/finance/catalogs');
  check(`${kind}: stable id and totals after rename`, catalogs[kind].some((x) => x.id === entry.id && x.name === renamed && x.cents === (kind === 'accounts' ? 20235 : 12345)));
  const expenses = await admin('GET', `/admin/finance/expenses?month=${period}`);
  check(`${kind}: historical expense label and amount updated together`, expenses.entries.some((x) => x.id === expense.id && x.amountCents === 12345 && (kind === 'categories' ? x.category : x.paidFrom) === renamed));
  if (payment) check('historical payroll keeps payment identity and amount', (await admin('GET', `/admin/finance/payments?month=${period}`)).payments.some((x) => x.id === payment.id && x.paidFrom === renamed && x.amountCents === 7890));
  const legacy = await admin('POST', `/admin/finance/${kind}`, { name: old.toUpperCase() });
  check(`${kind}: old names resolve case-insensitively to current entry`, legacy.id === entry.id && legacy.name === renamed);
  await admin('POST', '/admin/finance/expenses', body);
  if (kind === 'accounts') await admin('POST', '/admin/finance/payments', { teacherId: teacher.id, date, amountCents: 100, method: 'transfer', paidFrom: old });
  catalogs = await admin('GET', '/admin/finance/catalogs');
  check(`${kind}: older clients cannot recreate previous catalog name`, !catalogs[kind].some((x) => x.name.toLowerCase() === old.toLowerCase()));
  const other = await admin('POST', `/admin/finance/${kind}`, { name: `${old} otro` });
  await admin('PATCH', `/admin/finance/${kind}/${other.id}`, { name: renamed.toUpperCase() }, 409);
  await admin('PATCH', `/admin/finance/${kind}/${other.id}`, { name: old }, 409);
  await admin('PATCH', `/admin/finance/${kind}/${other.id}`, { name: '   ' }, 400);
  check(`${kind}: duplicate and alias collisions reject without partial rename`, (await admin('GET', '/admin/finance/catalogs'))[kind].some((x) => x.id === other.id && x.name === `${old} otro`));
}
// Default entries must remain dynamic, including fixed costs inserted by older clients.
const defaults = await admin('GET', '/admin/finance/catalogs');
const studio = defaults.accounts.find((x) => x.id === 'acc-slou'), fixed = defaults.categories.find((x) => x.id === 'cat-fijos');
try {
  await admin('PATCH', `/admin/finance/accounts/${studio.id}`, { name: `Estudio ${stamp}` });
  await admin('PATCH', `/admin/finance/categories/${fixed.id}`, { name: `Fijos ${stamp}` });
  const teachers = await admin('GET', '/admin/finance/teachers');
  check('default account is loaded by stable id, never recreated by its old label', teachers.accounts[0] === `Estudio ${stamp}` && !teachers.accounts.includes(studio.name));
  const fixedExpense = await admin('POST', '/admin/finance/expenses', { recurring: { name: `Renta QA ${stamp}` }, paidFrom: studio.name, period, amountCents: 900, concept: 'QA' });
  const rows = await admin('GET', `/admin/finance/expenses?month=${period}`);
  check('fixed-cost defaults and legacy names use renamed catalogs', rows.entries.some((x) => x.id === fixedExpense.id && x.category === `Fijos ${stamp}` && x.paidFrom === `Estudio ${stamp}`));
} finally {
  await admin('PATCH', `/admin/finance/accounts/${studio.id}`, { name: studio.name });
  await admin('PATCH', `/admin/finance/categories/${fixed.id}`, { name: fixed.name });
}
await anon('DELETE', `/admin/finance/teachers/${teacher.id}`, undefined, 401);
await staff('DELETE', `/admin/finance/teachers/${teacher.id}`, undefined, 403);
await admin('DELETE', '/admin/finance/teachers/missing', undefined, 404);
await admin('DELETE', `/admin/finance/teachers/${teacher.id}`, undefined, 409);
check('deletion requires admin and preserves teachers with history', (await admin('GET', '/admin/finance/teachers')).teachers.some((x) => x.id === teacher.id));
const unused = await admin('POST', '/admin/finance/teachers', { name: `Sin vínculos ${stamp}`, scheme: 'per_class_tiered' });
await admin('PUT', `/admin/teacher-access/${unused.id}`, { email: `teacher-${stamp}@slou.test` });
await admin('DELETE', `/admin/finance/teachers/${unused.id}`, undefined, 409);
check('teacher access alone prevents deletion', true);
await admin('DELETE', `/admin/teacher-access/${unused.id}`);
await admin('DELETE', `/admin/finance/teachers/${unused.id}`);
await admin('DELETE', `/admin/finance/teachers/${unused.id}`, undefined, 404);
check('unlinked teacher can be permanently deleted', !(await admin('GET', '/admin/finance/teachers')).teachers.some((x) => x.id === unused.id));
console.log(`${passed} ALL PASSED`);
