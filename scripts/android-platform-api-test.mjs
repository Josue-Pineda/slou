// Isolated local DB only. Never supply a production URL/state path.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const base = process.argv[2], state = process.env.SLOU_STATE;
assert.ok(/^http:\/\/localhost:\d+$/.test(base ?? '') && state, 'explicit local server and SLOU_STATE required');
let passed = 0;
const check = (name, ok) => { assert.ok(ok, name); passed++; console.log(`PASS ${name}`); };
const client = () => {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + '/api' + path, { method, headers: { Origin: base, 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: await res.json() };
  };
};
const rows = (sql) => JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--command', sql, '--json'], { encoding: 'utf8' }))[0].results;
const token = 'fcm-qa-' + Date.now(), deviceId = crypto.randomUUID();
const anon = client(), a = client(), b = client();
const stamp = Date.now();
for (const [i, c] of [[1, a], [2, b]]) {
  const r = await c('POST', '/register', { firstName: 'Prueba', lastName: 'FCM', email: `fcm-${i}-${stamp}@slou.test`, phone: `555${String(stamp).slice(-6)}${i}`, privacyAccepted: true });
  check('local customer ' + i + ' registers', r.status === 200);
}
const userA = (await a('GET', '/me')).data.user.id;
check('anonymous cannot register a token', [401, 403].includes((await anon('POST', '/me/push/android', { token, deviceId })).status));
check('malformed tokens fail', (await a('POST', '/me/push/android', { token: 'bad', deviceId })).status === 400);
const on = await a('POST', '/me/push/android', { token, deviceId });
check('valid device registers with honest unconfigured status', on.status === 200 && on.data.configured === false);
check('token saved once', rows(`SELECT COUNT(*) AS n FROM fcm_tokens WHERE token='${token}'`)[0].n === 1);
await a('POST', '/me/push/android', { token: token + '-rotated', deviceId });
check('rotation replaces the same device', rows(`SELECT COUNT(*) AS n FROM fcm_tokens WHERE user_id='${userA}'`)[0].n === 1 && rows(`SELECT COUNT(*) AS n FROM fcm_tokens WHERE token='${token}'`)[0].n === 0);
await b('POST', '/me/push/android/off', { deviceId });
check('another customer cannot disable her device', rows(`SELECT COUNT(*) AS n FROM fcm_tokens WHERE user_id='${userA}'`)[0].n === 1);
await b('POST', '/me/push/android', { token: token + '-rotated', deviceId });
check('same token moves to the new signed-in customer', rows(`SELECT COUNT(*) AS n FROM fcm_tokens WHERE user_id='${userA}'`)[0].n === 0);
await b('POST', '/me/push/android/off', { deviceId });
check('turning off removes only that device', rows(`SELECT COUNT(*) AS n FROM fcm_tokens WHERE token='${token}-rotated'`)[0].n === 0);
check('proof does not bypass bot checks while Integrity is off', (await anon('POST', '/auth/code/send', { channel: 'email', to: `invalid-${stamp}@slou.test`, playIntegrity: { challengeId: 'fake', token: 'fake' } })).status === 400);
const config = (await anon('GET', '/config')).data;
check('Android signup configured separately from iOS', config.androidSignup === 'open' && config.appSignup === 'open');
const assetLinks = await fetch(base + '/.well-known/assetlinks.json');
const associations = await assetLinks.json();
check('App Links advertise SLOU with a valid Play fingerprint', assetLinks.status === 200 && associations.some(({ relation, target }) =>
  relation.includes('delegate_permission/common.handle_all_urls') && target.namespace === 'android_app' &&
  target.package_name === 'mx.com.sloustudio.app' &&
  target.sha256_cert_fingerprints.some((cert) => /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(cert))));
console.log(`${passed} ANDROID API TESTS ALL PASSED`);
