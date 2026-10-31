// Client dashboard contract and booking lifecycle against an isolated local server.
import assert from 'node:assert/strict';
const base = process.argv[2] ?? 'http://localhost:5187';
const run = Date.now().toString(36);
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`${base}/api${path}`, {
      method, headers: { Origin: base, 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data = await res.json();
    assert.ok(res.ok, `${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  };
}
const admin = client(), member = client(), other = client();
assert.equal((await admin('GET', '/config')).devLogin, true, 'local server only');
await admin('POST', '/auth/dev', { email: 'admin@slou.test' });
for (const [c, suffix] of [[member, '1'], [other, '2']]) {
  await c('POST', '/register', {
    firstName: 'Prueba', lastName: 'Inicio', email: `home-${run}-${suffix}@slou.test`,
    phone: `55${String(Date.now()).slice(-7)}${suffix}`, privacyAccepted: true,
  });
}
const me = await member('GET', '/me');
const product = await admin('POST', '/staff/catalog', {
  name: `Prueba inicio ${run}`, category: 'other', priceCents: 10000, package: { credits: 4, days: 30 },
});
await admin('POST', '/staff/sales', {
  saleId: crypto.randomUUID(), customerPublicId: me.user.publicId,
  items: [{ productId: product.product.id, qty: 1 }], paymentMethod: 'card',
});
const schedule = await member('GET', '/me/schedule');
const slot = schedule.classes.find(k => !k.started && k.free > 0 && !k.mine &&
  Date.parse(`${k.date}T${k.time}:00-06:00`) - Date.now() > (schedule.cancelHours + 1) * 3_600_000);
assert.ok(slot, 'seed timetable with smoke before this check');
await member('POST', '/me/waiver', { accept: true, notes: '' });
await member('POST', '/me/bookings', { date: slot.date, time: slot.time, waitlist: false });
const booked = await member('GET', '/me/schedule');
assert.equal(booked.packages.find(p => p.name === product.product.name).left, 3);
let mine = booked.bookings.find(b => b.date === slot.date && b.time === slot.time);
assert.ok(mine.bed >= 1 && mine.bed <= schedule.beds, "the server manages capacity without a place selection");
const history = (await member('GET', '/me')).history;
assert.ok(history.bookings.some(b => b.id === mine.id && b.status === 'booked'));
assert.ok(history.visits.some(p => p.items.some(i => i.name === product.product.name)));
assert.equal((await other('GET', '/me')).history.bookings.length, 0);
assert.equal((await other('GET', '/me')).history.visits.length, 0);
await member('POST', `/me/bookings/${mine.id}/cancel`, {});
assert.ok((await member('GET', '/me')).history.bookings.some(b => b.id === mine.id && b.status === 'cancelled'));
assert.equal((await member('GET', '/me/schedule')).packages.find(p => p.name === product.product.name).left, 4);
await member('POST', '/me/bookings', { date: slot.date, time: slot.time, waitlist: false });
mine = (await member('GET', '/me/schedule')).bookings.find(b => b.date === slot.date && b.time === slot.time);
await admin('POST', `/staff/bookings/${mine.id}/checkin`, {});
const stats = await member('GET', '/me/stats');
assert.ok((28 <= stats.monthDays.length && stats.monthDays.length <= 31));
assert.equal(new Set(stats.monthDays.map(d => d.date)).size, stats.monthDays.length);
assert.ok(stats.monthDays.every(d => d.date.startsWith(stats.monthDays[0].date.slice(0, 7))));
// A future check-in must not count as attendance today.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
assert.equal(stats.total, slot.date <= today ? 1 : 0);
if (slot.date <= today) assert.ok(stats.monthDays.find(d => d.date === slot.date)?.attended);
await admin('POST', `/staff/bookings/${mine.id}/cancel`, { late: false });
assert.ok((await member('GET', '/me')).history.bookings.some(b => b.id === mine.id && b.status === 'cancelled'));
assert.equal((await member('GET', '/me/schedule')).packages.find(p => p.name === product.product.name).left, 4);
console.log('ALL PASSED: client cancellation, credits 4→3→4, automatic capacity, purchase, reservation history, account isolation and monthly attendance');
