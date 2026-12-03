import assert from 'node:assert/strict';
import { build } from 'esbuild';
const base = process.argv[2] ?? 'http://localhost:5173';
let passed = 0;
const check = (name, ok) => { assert.ok(ok, name); console.log(`PASS ${++passed}: ${name}`); };
const compiled = await build({ entryPoints: ['worker/kiosk.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { kioskRosterWindow } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const lesson = (time, date = '2026-11-24') => ({ date, time });
const day = [lesson('23:00', '2026-11-23'), lesson('08:00'), lesson('09:00'), lesson('10:00')];
const activeAt = (iso) => kioskRosterWindow({}, day, Date.parse(iso)).current?.time;
check('the 09:00 class takes over at 08:45 and remains active at 08:50 and 09:00 CDMX',
  activeAt('2026-11-24T14:44:59Z') === '08:00' && ['14:45:00','14:50:00','15:00:00'].every(t => activeAt(`2026-11-24T${t}Z`) === '09:00'));
check('after midnight yesterday’s roster is gone and the next class has no names yet',
  activeAt('2026-11-24T06:00:00Z') === undefined && kioskRosterWindow({}, day, Date.parse('2026-11-24T06:00:00Z')).next.time === '08:00');
function client() {
  const jar = new Map();
  return async (method, path, body, expected = 200) => {
    const r = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, Cookie: [...jar].map(([k,v]) => `${k}=${v}`).join('; '), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const raw of r.headers.getSetCookie()) { const [pair] = raw.split(';'); const at = pair.indexOf('='); jar.set(pair.slice(0,at), pair.slice(at+1)); }
    const data = await r.json(); assert.equal(r.status, expected, `${method} ${path}: ${JSON.stringify(data)}`); return data;
  };
}
const admin = client(), kiosk = client(), anon = client(), customer = client();
await admin('POST', '/auth/dev', { email: 'admin@slou.test' });
await admin('POST', '/admin/staff', { email: 'kiosk@slou.test' });
await kiosk('POST', '/auth/dev', { email: 'kiosk@slou.test' });
const { today } = await admin('GET', '/admin/finance/payroll');
const tomorrow = new Date(Date.parse(`${today}T12:00Z`)+86400000).toISOString().slice(0,10);
const calendar = await admin('GET', `/staff/bookings/calendar?from=${today}&to=${tomorrow}`);
const occupied = new Set(calendar.classes.map(k => k.time));
const time = Array.from({length:59},(_,n)=>`02:${String(n+1).padStart(2,'0')}`).find(t=>!occupied.has(t));
assert.ok(time,'a free fixture class time');
const { teachers } = await admin('GET', '/admin/finance/teachers');
const teacher = teachers.find(t => t.active);
for (const date of [today, tomorrow]) await admin('POST', '/staff/classes/extra', { date, time: time, teacherId: teacher.id });
const suffix = Date.now().toString(36);
const users = [];
for (let n=0; n<9; n++) {
  const c = n === 0 ? customer : client();
  const reg = await c('POST','/register',{firstName:`Kiosco${suffix}`,lastName:n === 0 ? 'Álvarez' : `Prueba ${n}`, email:`kiosk-${suffix}-${n}@slou.test`, phone:`55${String(Date.now()).slice(-6)}${n}1`,privacyAccepted:true,marketingOptIn:false});
  users.push(reg.user.id);
}
await customer('POST', '/staff/kiosk', {}, 403);
await anon('GET','/kiosk',undefined,401);
await anon('GET','/kiosk/search?q=Kiosco',undefined,401);
await anon('GET','/kiosk/roster',undefined,401);
await admin('GET','/kiosk/roster',undefined,401);
check('anonymous and customer sessions cannot activate or search the kiosk',true);
const bookings=[];
for (let n=0;n<7;n++) bookings.push((await admin('POST','/staff/bookings',{userId:users[n],date:today,time:time,via:'courtesy',waitlist:n===6})).booking);
const other = (await admin('POST','/staff/bookings',{userId:users[0],date:tomorrow,time:time,via:'courtesy'})).booking;
await admin('POST',`/staff/bookings/${bookings[1].id}/cancel`,{});
await admin('POST',`/staff/bookings/${bookings[2].id}/noshow`,{});
// Cancellation promotes the original waitlist, so add a fresh waiting reservation.
bookings[6] = (await admin('POST','/staff/bookings',{userId:users[8],date:today,time,via:'courtesy',waitlist:true})).booking;
const live = await fetch(`${base}/api/fitune/live`, {method:'POST',headers:{Origin:'chrome-extension://slou',Authorization:'Bearer dev-fitune-token','Content-Type':'application/json'},body:JSON.stringify({rows:[{email:`kiosk-${suffix}-7@slou.test`,name:`Kiosco${suffix} Fitune`,classDate:today,classTime:time,className:'Pilates',status:'booked',payment:'wellhub'}],scanned:[`${today} ${time}`]})});
assert.equal(live.status,200, await live.text());
await kiosk('POST','/staff/kiosk',{});
await kiosk('GET','/me',undefined,401);
await kiosk('GET','/staff/search?q=Ana',undefined,401);
await kiosk('GET','/admin/finance/payroll',undefined,401);
check('activation replaces the staff session and denies privileged APIs',true);
check('kiosk has studio-local date', (await kiosk('GET','/kiosk')).today===today);
const found = await kiosk('GET',`/kiosk/search?q=${encodeURIComponent(`alvarez kiosco${suffix}`)}`);
check('accent-insensitive multiword search only returns today',found.bookings.length===1 && found.bookings[0].id===bookings[0].id);
check('search returns only kiosk fields', Object.keys(found.bookings[0]).sort().join(',')==='className,id,name,status,teacher,time');
check('empty and short searches return no names',(await kiosk('GET','/kiosk/search?q=')).bookings.length===0 && (await kiosk('GET','/kiosk/search?q=a')).bookings.length===0);
for(const id of [bookings[1].id,bookings[2].id,bookings[6].id,other.id,'missing']) await kiosk('POST',`/kiosk/bookings/${id}/checkin`,{},409);
check('cancelled, no-show, waitlist, tomorrow and missing reservations reject',true);
await Promise.all([kiosk('POST',`/kiosk/bookings/${bookings[0].id}/checkin`,{}),kiosk('POST',`/kiosk/bookings/${bookings[0].id}/checkin`,{})]);
const roster = await admin('GET',`/staff/bookings/roster?date=${today}&time=${time}`);
check('concurrent retries leave one attended booking',roster.bookings.find(b=>b.id===bookings[0].id)?.status==='attended');
const profile = await admin('GET',`/staff/customers/${users[0]}/profile`);
check('attendance mirror is not duplicated',profile.visits.filter(v=>v.date===today && v.time===time).length===1);
const fitune = roster.bookings.find(b=>b.source==='fitune');
assert.ok(fitune,'Fitune booking imported');
await kiosk('POST',`/kiosk/bookings/${fitune.id}/checkin`,{});
check('Fitune imported reservation can check in', (await admin('GET',`/staff/bookings/roster?date=${today}&time=${time}`)).bookings.find(b=>b.id===fitune.id)?.status==='attended');
await admin('PATCH',`/admin/finance/teachers/${teacher.id}`,{name:`${teacher.name} Kiosco`});
check('teacher names are read dynamically',(await kiosk('GET',`/kiosk/search?q=Kiosco${suffix}`)).bookings.every(b=>b.teacher===`${teacher.name} Kiosco`));
await admin('PATCH',`/admin/finance/teachers/${teacher.id}`,{name:teacher.name});

let active = await kiosk('GET', '/kiosk/roster');
if (!active.current) {
  await admin('POST', '/staff/classes/extra', { date: today, time: '00:00', teacherId: teacher.id });
  active = await kiosk('GET', '/kiosk/roster');
}
assert.ok(active.current);
assert.equal(active.date, today);
const classTime = active.current.time;
// Fitune and internal fields are deliberately omitted from the public tablet roster.
const rosterStudent = active.bookings[0] ?? (await admin('POST', '/staff/bookings', { userId: users[1], date: today, time: classTime, via: 'courtesy' })).booking;
const rosterData = await kiosk('GET', '/kiosk/roster');
check('the kiosk session lists names, states and discrete milestone tags for the current class only', rosterData.bookings.length > 0
  && rosterData.bookings.every(b => Object.keys(b).sort().join(',') === 'id,milestoneTag,name,status')
  && rosterData.bookings.some(b => b.milestoneTag === '1ª clase')
  && !rosterData.bookings.some(b => b.id === other.id));
const mark = (id, status, expected = 200) => kiosk('POST', `/kiosk/bookings/${id}/attendance`, { status }, expected);
await mark(other.id, 'attended', 409);
await mark(rosterStudent.id, 'cancelled', 400);
await anon('POST', `/kiosk/bookings/${rosterStudent.id}/attendance`, { status: 'attended' }, 401);
await mark(rosterStudent.id, 'no_show');
await kiosk('POST', `/kiosk/bookings/${rosterStudent.id}/checkin`, {}, 409);
await mark(rosterStudent.id, 'attended');
await mark(rosterStudent.id, 'attended');
const attendance = await admin('GET', `/staff/bookings/roster?date=${today}&time=${classTime}`);
check('a tablet can correct the attendance of the active class and reception sees it',
  attendance.bookings.find(b => b.id === rosterStudent.id)?.status === 'attended');

await kiosk('POST','/kiosk/close',{});
await kiosk('GET','/kiosk/search?q=Kiosco',undefined,401);
await kiosk('GET','/kiosk/roster',undefined,401);
await kiosk('POST',`/kiosk/bookings/${bookings[0].id}/checkin`,{},401);
await kiosk('GET','/me',undefined,401);
check('closing revokes kiosk without restoring staff',true);
await kiosk('POST','/auth/dev',{email:'kiosk@slou.test'});
await kiosk('POST','/staff/kiosk',{});
await admin('DELETE','/admin/staff/kiosk%40slou.test');
await kiosk('GET','/kiosk',undefined,401);
check('removing staff access immediately revokes their kiosk',true);
const wrongOrigin = await fetch(`${base}/api/kiosk/close`,{method:'POST',headers:{Origin:'https://example.com'}});
check('cross-origin writes are denied',wrongOrigin.status===403);
console.log(`${passed} ALL PASSED`);
