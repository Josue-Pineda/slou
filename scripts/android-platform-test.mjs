// Real JWT signatures and mocked Google boundaries: no tokens leave this process.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { generateKeyPair, exportPKCS8, jwtVerify } from 'jose';
const compile = async (file) => {
  const r = await build({ entryPoints: [file], bundle: true, platform: 'node', format: 'esm', write: false });
  return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`);
};
const { googleAccessToken } = await compile('worker/google.ts');
const { fcmTo } = await compile('worker/fcm.ts');
const { validIntegrity, playIntegrityOk } = await compile('worker/playintegrity.ts');
const { sendReminders, sendRetentionNudges } = await compile('worker/push.ts');
const { default: worker } = await compile('worker/index.ts');
let tests = 0;
const check = (label, condition) => { assert.ok(condition, label); tests++; console.log(`PASS ${label}`); };
const maintenanceEnv = { MAINTENANCE_MODE: '1', DB: new Proxy({}, { get() { throw new Error('maintenance touched D1'); } }) };
for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
  const result = await worker.fetch(new Request('https://slou.jpblabs.workers.dev/api/config', { method }), maintenanceEnv, {});
  check(`maintenance blocks ${method} before accessing D1`, result.status === 503 && result.headers.get('Retry-After') === '60' && result.headers.get('Cache-Control') === 'no-store');
}
await worker.scheduled({}, maintenanceEnv, { waitUntil() { throw new Error('maintenance started reminders'); } });
check('maintenance skips scheduled reminders', true);
const pair = await generateKeyPair('RS256', { extractable: true });
const raw = JSON.stringify({ project_id: 'test-only', client_email: 'sender@test-only.iam.gserviceaccount.com', private_key: await exportPKCS8(pair.privateKey) });
const realFetch = globalThis.fetch;
let oauthCalls = 0, deliveryStatus = 200, errorCode = '', deleted = 0, payload, decodeVerdict;
globalThis.fetch = async (url, options) => {
  if (url === 'https://oauth2.googleapis.com/token') {
    oauthCalls++;
    const jwt = new URLSearchParams(options.body).get('assertion');
    const { payload: claims } = await jwtVerify(jwt, pair.publicKey, { audience: 'https://oauth2.googleapis.com/token' });
    check('service-account assertion has correct issuer and scope', claims.iss === 'sender@test-only.iam.gserviceaccount.com' && claims.scope.startsWith('https://www.googleapis.com/auth/'));
    return Response.json({ access_token: 'fake-access', expires_in: 3600 });
  }
  if (String(url).startsWith('https://playintegrity.googleapis.com/')) return Response.json({ tokenPayloadExternal: decodeVerdict });
  check('FCM uses configured project and bearer token', url === 'https://fcm.googleapis.com/v1/projects/test-only/messages:send' && options.headers.Authorization === 'Bearer fake-access');
  payload = JSON.parse(options.body);
  return deliveryStatus === 200 ? Response.json({ name: 'projects/test-only/messages/123' })
    : Response.json({ error: { details: [{ errorCode }] } }, { status: deliveryStatus });
};
try {
  await googleAccessToken(raw, 'https://www.googleapis.com/auth/firebase.messaging');
  await googleAccessToken(raw, 'https://www.googleapis.com/auth/firebase.messaging');
  check('OAuth access token is reused before expiry', oauthCalls === 1);
  await googleAccessToken(raw, 'https://www.googleapis.com/auth/playintegrity');
  check('different scopes do not share a token', oauthCalls === 2);
  const env = { FCM_PROJECT_ID: 'test-only', FCM_SERVICE_ACCOUNT: raw, DB: {
    prepare(sql) { return { bind(...args) { return {
      async all() { check('FCM queries only the target customer', args[0] === 'user-a'); return { results: [{ token: 'test-token' }] }; },
      async run() { check('invalid token deletion is scoped to its owner', sql.includes('user_id = ?') && args[1] === 'user-a'); deleted++; },
    }; } }; },
  } };
  const reminder = { title: 'Tu clase', body: 'Libera tu lugar si no puedes ir.', tab: 'clases', bookingId: 'booking-a' };
  check('unconfigured FCM reports no delivery', (await fcmTo({ DB: env.DB }, 'user-a', reminder)).configured === false);
  check('FCM counts successful delivery', (await fcmTo(env, 'user-a', reminder)).sent === 1);
  check('data-only payload carries owner, kind and booking with no automatic notification', !payload.message.notification && payload.message.data.userId === 'user-a' && payload.message.data.bookingId === 'booking-a' && payload.message.data.kind === 'reminder' && payload.message.android.collapse_key === 'reminder-booking-a');
  await fcmTo(env, 'user-a', { ...reminder, kind: 'promotion' });
  check('promotion push uses a distinct kind and collapse_key from the class reminder', payload.message.data.kind === 'promotion' && payload.message.android.collapse_key === 'promotion-booking-a');
  await fcmTo(env, 'user-a', { title: '¡25 clases!', body: 'Comparte tu logro.', tab: 'inicio', kind: 'milestone', nudgeId: '25' });
  check('milestone push uses milestone kind, inicio tab, and nudgeId collapse_key', payload.message.data.kind === 'milestone' && payload.message.data.tab === 'inicio' && payload.message.data.nudgeId === '25' && payload.message.android.collapse_key === 'milestone-25');
  await fcmTo(env, 'user-a', { title: 'Tu paquete vence pronto', body: 'Agenda esta semana.', tab: 'reservar', kind: 'expiring', nudgeId: 'pack-1' });
  check('expiring push uses expiring kind and pack collapse_key', payload.message.data.kind === 'expiring' && payload.message.android.collapse_key === 'expiring-pack-1');
  deliveryStatus = 400; errorCode = 'INVALID_ARGUMENT'; await fcmTo(env, 'user-a', reminder);
  check('payload errors preserve the token', deleted === 0);
  deliveryStatus = 404; errorCode = 'UNREGISTERED'; const r = await fcmTo(env, 'user-a', reminder);
  check('unregistered tokens are removed and counted as failures', deleted === 1 && r.failed === 1);
  const now = Date.now();
  const good = { requestDetails: { requestPackageName: 'mx.com.sloustudio.app', requestHash: 'hash', timestampMillis: String(now) },
    appIntegrity: { packageName: 'mx.com.sloustudio.app', appRecognitionVerdict: 'PLAY_RECOGNIZED', certificateSha256Digest: ['certificate'] },
    deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] }, accountDetails: { appLicensingVerdict: 'LICENSED' } };
  check('recognized licensed device accepts a matching fresh challenge', validIntegrity(good, 'hash', 'certificate', now));
  for (const [name, change] of [
    ['wrong hash', x => x.requestDetails.requestHash = 'other'],
    ['expired token', x => x.requestDetails.timestampMillis = String(now - 121000)],
    ['future token', x => x.requestDetails.timestampMillis = String(now + 31000)],
    ['wrong requested package', x => x.requestDetails.requestPackageName = 'other.app'],
    ['wrong app package', x => x.appIntegrity.packageName = 'other.app'],
    ['unrecognized app', x => x.appIntegrity.appRecognitionVerdict = 'UNRECOGNIZED_VERSION'],
    ['wrong certificate', x => x.appIntegrity.certificateSha256Digest = ['other']],
    ['device without integrity', x => x.deviceIntegrity.deviceRecognitionVerdict = []],
    ['unlicensed install', x => x.accountDetails.appLicensingVerdict = 'UNLICENSED'],
  ]) { const bad = structuredClone(good); change(bad); check(`Integrity rejects ${name}`, !validIntegrity(bad, 'hash', 'certificate', now)); }
  check('missing integrity payload is rejected', !validIntegrity({}, 'hash', 'certificate', now));
  const challenge = 'one-use-challenge';
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(challenge))).toString('base64url');
  decodeVerdict = structuredClone(good); decodeVerdict.requestDetails.requestHash = hash;
  let challengeLeft = true;
  const integrityEnv = { PLAY_INTEGRITY_PROJECT_NUMBER: '123', PLAY_INTEGRITY_CERT_SHA256: 'certificate', PLAY_INTEGRITY_SERVICE_ACCOUNT: raw,
    DB: { prepare() { return { bind() { return { async first() { const available = challengeLeft; challengeLeft = false; return available ? { challenge } : null; } }; } }; } } };
  check('Integrity verifies the decoded Google verdict against a one-use DB challenge', await playIntegrityOk(integrityEnv, { challengeId: 'id', token: 'opaque-token' }));
  check('replaying an integrity challenge fails', !await playIntegrityOk(integrityEnv, { challengeId: 'id', token: 'opaque-token' }));
  const certHex = Array(32).fill('AB').join(':');
  const asset = await worker.fetch(new Request('https://slou.test/.well-known/assetlinks.json'), { ANDROID_APP_LINK_SHA256: certHex }, {});
  const assetJson = await asset.json();
  check('assetlinks advertises only the configured app certificate', asset.status === 200 && assetJson[0].target.sha256_cert_fingerprints[0] === certHex);
  check('assetlinks authorizes App Links and Android Passkeys', assetJson[0].relation.includes('delegate_permission/common.handle_all_urls') && assetJson[0].relation.includes('delegate_permission/common.get_login_creds'));
  const config = await worker.fetch(new Request('https://slou.test/api/config'), { ...integrityEnv, APPATTEST_APP_ID: 'TEAM.mx.com.sloustudio.app' }, {});
  const cfg = await config.json();
  check('Android Integrity and iOS App Attest coexist in config', cfg.androidSignup === 'integrity' && cfg.appSignup === 'attest');
  let reminded = false, expiryClaimed = false, comebackClaimed = false;
  const cronEnv = { FCM_PROJECT_ID: 'test-only', FCM_SERVICE_ACCOUNT: raw, DB: { prepare(sql) { return { bind() { return this; },
    async all() {
      if (sql.includes('SELECT b.id, b.user_id')) return { results: reminded ? [] : [{ id: 'booking-a', userId: 'user-a' }] };
      if (sql.includes('FROM client_packages p JOIN users u')) return { results: expiryClaimed ? [] : [{ id: 'pack-exp', userId: 'user-a', expiresOn: '2026-12-07', credits: 5, used: 3 }] };
      if (sql.includes('SELECT u.id AS userId')) return { results: comebackClaimed ? [] : [{ userId: 'user-a', prevPush: null }] };
      if (sql.includes('FROM fcm_tokens')) return { results: [{ token: 'test-token' }] };
      return { results: [] };
    },
    async first() {
      if (sql.includes('reminder_hours')) return { value: '2' };
      if (sql.startsWith('UPDATE bookings')) { if (reminded) return null; reminded = true; return { id: 'booking-a' }; }
      if (sql.startsWith('UPDATE client_packages')) { if (expiryClaimed) return null; expiryClaimed = true; return { id: 'pack-exp' }; }
      if (sql.startsWith('UPDATE users SET last_comeback_push_at')) { if (comebackClaimed) return null; comebackClaimed = true; return { id: 'user-a' }; }
      return { id: 'booking-a', date: '2026-10-31', time: '08:00', name: 'Pilates' };
    },
    async run() {
      if (sql.includes('reminded_at = NULL')) reminded = false;
      if (sql.includes('expiry_notified_at = NULL')) expiryClaimed = false;
      if (sql.startsWith('UPDATE users SET last_comeback_push_at = ? WHERE id = ? AND last_comeback_push_at')) comebackClaimed = false;
    },
  }; } } };
  deliveryStatus = 500; errorCode = 'INTERNAL';
  check('failed reminder delivery leaves the booking eligible for retry', (await sendReminders(cronEnv)).sent === 0 && !reminded && !expiryClaimed && !comebackClaimed);
  deliveryStatus = 200;
  check('successful reminder is marked delivered', (await sendReminders(cronEnv)).sent === 1 && reminded);
  check('next sweep does not redeliver a successful reminder', (await sendReminders(cronEnv)).due === 0);
  expiryClaimed = false; comebackClaimed = false;
  const nudges1 = await sendRetentionNudges(cronEnv, { forceDaytime: true });
  check('retention nudges deliver expiring-pack and 14-day comeback once', nudges1.expiring === 1 && nudges1.comeback === 1 && expiryClaimed && comebackClaimed);
  const nudges2 = await sendRetentionNudges(cronEnv, { forceDaytime: true });
  check('retention nudges do not redeliver once claimed', nudges2.expiring === 0 && nudges2.comeback === 0);

} finally { globalThis.fetch = realFetch; }
console.log(`${tests} ANDROID PLATFORM TESTS ALL PASSED`);
