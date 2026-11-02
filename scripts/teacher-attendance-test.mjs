// End-to-end permissions and live reservation tests, against isolated local D1.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
const compiled = await build({ entryPoints: ['worker/teachers.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { teacherOpensAt } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
let passed = 0;
const check = (name, value) => { assert.ok(value, name); console.log(`OK ${++passed}: ${name}`); };
const opening = teacherOpensAt({ STUDIO_UTC_OFFSET: '-6 hours' }, '2026-11-02', '08:00');
check('08:00 CDMX opens at 07:45 exactly', opening === Date.parse('2026-11-02T13:45:00Z'));
check('opening is not affected by browser timezone', teacherOpensAt({}, '2026-11-02', '00:05') === Date.parse('2026-11-02T05:50:00Z'));
const BASE = process.argv[2] ?? 'http://localhost:5197';
function client() {
  let cookie = '';
  return async (method, path, body, status = 200) => {
    const res = await fetch(`${BASE}/api${path}`, { method, headers: { Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const data = await res.json();
    assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
    if (path.startsWith('/teacher/') && status === 200) assert.equal(res.headers.get('cache-control'), 'no-store');
    return data;
  };
}
const admin = client(), a = client(), b = client(), anonymous = client();
await anonymous('GET', '/teacher/day', null, 401);
await admin('POST', '/auth/dev', { email: 'admin@slou.test' });
const suffix = Date.now().toString(36), emailA = `teacher-a-${suffix}@slou.test`, emailB = `teacher-b-${suffix}@slou.test`;
const teacherA = await admin('POST', '/admin/finance/teachers', { name: `Maestra Ana Ángeles ${suffix}`, scheme: 'per_class_tiered' });
const teacherB = await admin('POST', '/admin/finance/teachers', { name: `Maestra Beatriz ${suffix}`, scheme: 'per_class_tiered' });
await admin('PUT', `/admin/teacher-access/${teacherA.id}`, { email: ` ${emailA.toUpperCase()} ` });
await admin('PUT', `/admin/teacher-access/${teacherB.id}`, { email: emailA }, 409);
await admin('PUT', `/admin/teacher-access/${teacherB.id}`, { email: 'admin@slou.test' }, 409);
await admin('PUT', `/admin/teacher-access/${teacherB.id}`, { email: emailB });
const signed = await a('POST', '/auth/dev', { email: emailA });
check('verified teacher email grants teacher role', signed.user.role === 'teacher');
await b('POST', '/auth/dev', { email: emailB });
for (const path of ['/staff/home', '/staff/bookings/roster?date=2026-11-02&time=08:00', '/staff/search?q=Ana', '/admin/teacher-access', '/admin/finance/teachers']) await a('GET', path, null, 403);
await a('PUT', `/admin/teacher-access/${teacherB.id}`, { email: emailA }, 403);
await admin('GET', '/teacher/day', null, 403);
check('teacher cannot access reception, finance, other rosters or manage grants', true);
const day = await a('GET', '/teacher/day');
const date = day.date;
const wall = new Date(Date.parse(day.serverNow) - 6 * 3_600_000);
const minute = wall.getUTCHours() * 60 + wall.getUTCMinutes();
assert.ok(minute < 23 * 60, 'Run integration before 23:00 studio time to keep all fixtures on one day');
const time = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const open = time(minute + 5), locked = time(minute + 45), other = time(minute + 6);
await admin('POST', '/staff/classes/extra', { date, time: open, teacherId: teacherA.id });
await admin('POST', '/staff/classes/extra', { date, time: locked, teacherId: teacherA.id });
await admin('POST', '/staff/classes/extra', { date, time: other, teacherId: teacherB.id });
const live = async (rows) => {
  const r = await fetch(`${BASE}/api/fitune/live`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer dev-fitune-token' }, body: JSON.stringify({ rows, scanned: [`${date} ${open}`, `${date} ${locked}`, `${date} ${other}`] }) });
  assert.equal(r.status, 200); return r.json();
};
const rows = [
  { email: `student-one-${suffix}@slou.test`, name: 'María Fernanda de los Ángeles Hernández', classDate: date, classTime: open, status: 'booked', payment: 'fitpass' },
  { email: `student-hidden-${suffix}@slou.test`, name: 'Alumna futura privada', classDate: date, classTime: locked, status: 'booked', payment: 'wellhub' },
  { email: `student-other-${suffix}@slou.test`, name: 'Alumna de otra maestra', classDate: date, classTime: other, status: 'booked', payment: 'totalpass' },
];
await live(rows);
let result = await a('GET', '/teacher/day');
check('only own classes, no other teacher student data', result.classes.length === 2 && !JSON.stringify(result).includes('Alumna de otra maestra'));
check('future timetable visible without student names or ids', result.classes.find((k) => k.time === locked)?.available === false && !JSON.stringify(result).includes('Alumna futura privada'));
let roster = result.classes.find((k) => k.time === open);
check('open list includes Fitune origin and platform', roster.available && roster.bookings.length === 1 && roster.bookings[0].source === 'fitune' && roster.bookings[0].via === 'fitpass');
check('shows last received Fitune sync time', typeof result.fituneUpdatedAt === 'string');
const booking = roster.bookings[0];
await b('POST', `/teacher/bookings/${booking.id}/checkin`, {}, 403);
const hiddenRoster = await admin('GET', `/staff/bookings/roster?date=${date}&time=${locked}`);
await a('POST', `/teacher/bookings/${hiddenRoster.bookings[0].id}/checkin`, {}, 403);
check('ownership and opening enforced for writes too', true);
await a('POST', `/teacher/bookings/${booking.id}/checkin`, {});
result = await a('GET', '/teacher/day');
check('teacher check-in persists', result.classes.find((k) => k.time === open).bookings[0].status === 'attended');
await a('POST', `/teacher/bookings/${booking.id}/noshow`, {});
check('attendance can be corrected', (await a('GET', '/teacher/day')).classes.find((k) => k.time === open).bookings[0].status === 'no_show');
await a('POST', `/teacher/bookings/${booking.id}/checkin`, {});
rows.push({ email: `student-new-${suffix}@slou.test`, name: 'Reserva nueva ClassPass', classDate: date, classTime: open, status: 'booked', payment: 'classpass' });
await live(rows);
result = await a('GET', '/teacher/day');
roster = result.classes.find((k) => k.time === open);
check('next sync includes new bookings and ClassPass label', roster.bookings.length === 2 && roster.bookings.some((r) => r.platform === 'classpass'));
check('booked refresh from Fitune preserves manual arrival', roster.bookings.find((r) => r.id === booking.id).status === 'attended');
await live(rows.filter((r) => !r.name.includes('ClassPass')));
check('cancelled Fitune reservation disappears', (await a('GET', '/teacher/day')).classes.find((k) => k.time === open).bookings.length === 1);
// A native booking has a distinct origin even when it uses a platform.
const customer = await admin('POST', '/staff/customers', { firstName: 'Alumna interna', lastName: suffix, phone: `55${String(Date.now()).slice(-8)}`, email: `internal-${suffix}@slou.test`, marketingOptIn: false });
const customerId = customer.member?.id ?? customer.customer?.id ?? customer.id;
assert.ok(customerId, JSON.stringify(customer));
await admin('POST', '/staff/bookings', { userId: customerId, date, time: open, via: 'courtesy' });
check('internal reservations included', (await a('GET', '/teacher/day')).classes.find((k) => k.time === open).bookings.some((r) => r.source !== 'fitune' && r.via === 'courtesy'));
if (minute > 30) {
  const pastTime = time(minute - 30);
  await admin('POST', '/staff/classes/extra', { date, time: pastTime, teacherId: teacherA.id });
  check('list stays available after class start without a closing time', (await a('GET', '/teacher/day')).classes.find((k) => k.time === pastTime)?.available === true);
}
// A same-day override moves the class to its substitute, never to both teachers.
const weekday = ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const scheduleTime = time(minute + 7);
await admin('POST', '/admin/finance/schedule', { teacherId: teacherA.id, weekdays: [weekday], time: scheduleTime, startsOn: date });
const scheduled = (await admin('GET', `/staff/classes/day?date=${date}`)).slots.find((k) => k.teacherId === teacherA.id && k.time === scheduleTime);
assert.ok(scheduled?.slotId);
await admin('PUT', '/staff/classes/day/teachers', { date, changes: [{ scheduleId: scheduled.slotId, teacherId: teacherB.id }] });
check('daily substitution removes original teacher access', !(await a('GET', '/teacher/day')).classes.some((k) => k.time === scheduleTime));
check('substitute sees assigned class', (await b('GET', '/teacher/day')).classes.some((k) => k.time === scheduleTime));
const cancelled = await admin('POST', '/staff/classes/extra', { date, time: time(minute + 8), teacherId: teacherA.id });
await admin('POST', `/staff/classes/extra/${cancelled.id}/void`, {});
check('voided extra is absent from teacher timetable', !(await a('GET', '/teacher/day')).classes.some((k) => k.time === time(minute + 8)));
const codeClient = client();
const code = await codeClient('POST', '/auth/code/send', { channel: 'email', to: emailA });
const byCode = await codeClient('POST', '/auth/code/verify', { channel: 'email', to: emailA, code: code.devCode });
check('email code resolves same teacher when provider is enabled', byCode.user.role === 'teacher' && (await codeClient('GET', '/teacher/day')).teacher === result.teacher);
// Revocation is effective on the very next request, including an existing session.
await admin('DELETE', `/admin/teacher-access/${teacherB.id}`);
await b('GET', '/teacher/day', null, 403);
await b('POST', `/teacher/bookings/${booking.id}/checkin`, {}, 403);
check('revocation removes access from an existing session immediately', true);
await admin('PUT', `/admin/teacher-access/${teacherB.id}`, { email: emailB });
await admin('PATCH', `/admin/finance/teachers/${teacherB.id}`, { active: false });
await b('GET', '/teacher/day', null, 403);
check('inactive teacher cannot access lists', true);
writeFileSync('/tmp/slou-maestros-qa.json', JSON.stringify({ email: emailA, teacherId: teacherA.id, date, open, locked, student: booking.name }));
console.log(`${passed} TEACHER CHECKS ALL PASSED`);
