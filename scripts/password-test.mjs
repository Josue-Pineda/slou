// Exercise the real Worker and isolated D1, including revocation and role policy.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { localState } from './local-state.mjs';
const base = process.argv[2] || 'http://localhost:5173';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Local fixtures only');
const suffix = Date.now();
const email = `password-${suffix}@slou.test`, password = 'Una frase privada para SLOU 2026';
const sql = (command) => JSON.parse(execFileSync('npx', ['wrangler','d1','execute','DB','--local','--persist-to',localState() || '.wrangler/state','--json','--command',command], {encoding:'utf8'}));
const client = () => {
 let cookie = '';
 return async (path, body, status=200) => {
  const res = await fetch(base+'/api'+path, {method:body ? 'POST':'GET', headers:{Origin:base,'Content-Type':'application/json', 'CF-Connecting-IP': `192.0.2.${suffix % 250 + 1}`, Cookie:cookie}, ...(body ? {body:JSON.stringify(body)} : {})});
  const set = res.headers.getSetCookie().find(s=>s.startsWith('slou_session=')); if(set) cookie=set.split(';')[0];
  const json = await res.json(); assert.equal(res.status,status, `${path}: ${JSON.stringify(json)}`); return json;
 };
};
const first=client(), second=client();
const code=await first('/auth/code/send',{channel:'email',to:email});
await first('/auth/code/verify',{channel:'email',to:email,code:'000000',newPassword:password},400);
await first('/auth/password',{email,password},401);
await first('/auth/code/verify',{channel:'email',to:email,code:code.devCode,newPassword:'short'},400);
const ticket=await first('/auth/code/verify',{channel:'email',to:email,code:code.devCode,newPassword:password});
await first('/auth/complete',{ticket:ticket.ticket,firstName:'Carolina',lastName:'Pérez',phone:`55${String(suffix).slice(-8)}`,privacyAccepted:true,marketingOptIn:false});
const user=(await first('/me')).user;
assert.equal(user.role,'customer');
assert.equal((await second('/auth/password',{email:email.toUpperCase(),password})).user.id,user.id);
await second('/staff/home',null,403);
await second('/auth/password',{email,password:'another incorrect password'},401);
const db=sql(`SELECT password_hash FROM password_credentials WHERE email = '${email}'; SELECT expires_at FROM sessions WHERE user_id = '${user.id}';`);
assert.match(db[0].results[0].password_hash,/^scrypt:32768:8:3:/);
assert.ok(!db[0].results[0].password_hash.includes(password));
assert.ok(db[1].results.every(row=>row.expires_at.startsWith('9999-')));
const reset=await first('/auth/code/send',{channel:'email',to:email});
await first('/auth/code/verify',{channel:'email',to:email,code:reset.devCode,newPassword:password+' nueva'});
await second('/me',null,401);
await second('/auth/password',{email,password},401);
await second('/auth/password',{email,password:password+' nueva'});
await second('/auth/code/verify',{channel:'email',to:email,code:reset.devCode,newPassword:password},410);
console.log('PASS code ownership, length, single-use proof, hashed storage, login normalization, no staff access, permanent customer session, reset revocation');
// Role changes are checked on every request; receipt must expire after 24 hours.
sql(`INSERT INTO staff_emails (email, added_by, created_at) VALUES ('${email}', '${user.id}', '2026-11-03T00:00:00.000Z'); UPDATE sessions SET created_at = '2020-01-01T00:00:00.000Z' WHERE user_id = '${user.id}';`);
await second('/me',null,401);
sql(`DELETE FROM staff_emails WHERE email = '${email}';`);
const throttled=client(); for(let i=0;i<10;i++) await throttled('/auth/password',{email:`unknown-${suffix}@slou.test`,password},401);
await throttled('/auth/password',{email:`unknown-${suffix}@slou.test`,password},429);
console.log('PASS reception expires on role policy and unknown-account attempts are rate limited');
console.log('PASSWORD CHECKS ALL PASSED');
