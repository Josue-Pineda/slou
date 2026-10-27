// App Attest: proves a sign-up comes from a genuine copy of the SLOU iOS app on
// a real Apple device. It is the app's stand-in for the web's Turnstile check.
// Follows Apple's "Validating apps that connect to your server", steps 1–9,
// with WebCrypto only (no dependencies), so it also runs under plain Node for tests.

// Apple App Attestation Root CA (P-384, valid until 2045), from
// https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem
// SHA-256 fingerprint 1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32
const APPLE_ROOT_CA =
  "MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYwJAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwKQXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNaFw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlvbiBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9ybmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdhNbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9auYen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijVoyFraWVIyd/dganmrduC1bmTBGwD";

const NONCE_OID = "1.2.840.113635.100.8.2";
const CURVES: Record<string, [string, number]> = { "1.2.840.10045.3.1.7": ["P-256", 32], "1.3.132.0.34": ["P-384", 48] };
const HASHES: Record<string, string> = { "1.2.840.10045.4.3.2": "SHA-256", "1.2.840.10045.4.3.3": "SHA-384" };
const enc = new TextEncoder();
const AAGUID_PRODUCTION = new Uint8Array([...enc.encode("appattest"), 0, 0, 0, 0, 0, 0, 0]);
const AAGUID_DEVELOPMENT = enc.encode("appattestdevelop");

export const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const sha256 = async (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", all));
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

// ---------- DER (just what X.509 needs) ----------

interface Tlv { tag: number; start: number; header: number; end: number }
function tlv(b: Uint8Array, pos: number): Tlv {
  let len = b[pos + 1], header = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[pos + 2 + i];
    header += n;
  }
  if (pos + header + len > b.length) throw new Error("der_truncated");
  return { tag: b[pos], start: pos, header, end: pos + header + len };
}
function kids(b: Uint8Array, t: Tlv) {
  const out: Tlv[] = [];
  for (let p = t.start + t.header; p < t.end; ) { const k = tlv(b, p); out.push(k); p = k.end; }
  return out;
}
const inner = (b: Uint8Array, t: Tlv) => b.subarray(t.start + t.header, t.end);
const whole = (b: Uint8Array, t: Tlv) => b.subarray(t.start, t.end);

function oid(v: Uint8Array) {
  const parts = [Math.floor(v[0] / 40), v[0] % 40];
  let n = 0;
  for (const x of v.subarray(1)) { n = n * 128 + (x & 0x7f); if (!(x & 0x80)) { parts.push(n); n = 0; } }
  return parts.join(".");
}

function derTime(b: Uint8Array, t: Tlv) {
  const s = new TextDecoder().decode(inner(b, t));
  const full = t.tag === 0x17 ? (Number(s.slice(0, 2)) < 50 ? "20" : "19") + s : s; // UTCTime has a 2-digit year
  return new Date(`${full.slice(0, 4)}-${full.slice(4, 6)}-${full.slice(6, 8)}T${full.slice(8, 10)}:${full.slice(10, 12)}:${full.slice(12, 14)}Z`);
}

interface Cert {
  tbs: Uint8Array; sigAlg: string; sig: Uint8Array; spki: Uint8Array; curve: string; point: Uint8Array;
  notBefore: Date; notAfter: Date; extensions: Map<string, Uint8Array>;
}
function parseCert(der: Uint8Array): Cert {
  const [tbsT, algT, sigT] = kids(der, tlv(der, 0));
  const tbs = kids(der, tbsT);
  const i = tbs[0].tag === 0xa0 ? 1 : 0; // optional [0] version
  // serial, signature, issuer, validity, subject, subjectPublicKeyInfo, then [1] [2] [3]
  const [notBefore, notAfter] = kids(der, tbs[i + 3]);
  const spkiT = tbs[i + 5];
  const [keyAlg, keyBits] = kids(der, spkiT);
  const extensions = new Map<string, Uint8Array>();
  for (const t of tbs.slice(i + 6)) {
    if (t.tag !== 0xa3) continue;
    for (const e of kids(der, kids(der, t)[0])) {
      const parts = kids(der, e);
      extensions.set(oid(inner(der, parts[0])), inner(der, parts[parts.length - 1]));
    }
  }
  return {
    tbs: whole(der, tbsT),
    sigAlg: oid(inner(der, kids(der, algT)[0])),
    sig: inner(der, sigT).subarray(1), // BIT STRING: skip the unused-bits byte
    spki: whole(der, spkiT),
    curve: oid(inner(der, kids(der, keyAlg)[1])),
    point: inner(der, keyBits).subarray(1),
    notBefore: derTime(der, notBefore),
    notAfter: derTime(der, notAfter),
    extensions,
  };
}

// X.509 carries ECDSA signatures as DER SEQUENCE { r, s }; WebCrypto wants r || s.
function rawSignature(sig: Uint8Array, size: number) {
  const out = new Uint8Array(size * 2);
  kids(sig, tlv(sig, 0)).forEach((t, k) => {
    const v = inner(sig, t);
    const trimmed = v.subarray(Math.max(0, v.length - size));
    out.set(trimmed, k * size + size - trimmed.length);
  });
  return out;
}

async function signedBy(child: Cert, issuer: Cert) {
  const curve = CURVES[issuer.curve], hash = HASHES[child.sigAlg];
  if (!curve || !hash) return false;
  const key = await crypto.subtle.importKey("spki", issuer.spki.slice(), { name: "ECDSA", namedCurve: curve[0] }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash }, key, rawSignature(child.sig, curve[1]), child.tbs.slice());
}

// ---------- CBOR (maps, arrays, byte and text strings, unsigned ints) ----------

function cbor(b: Uint8Array): unknown {
  let p = 0;
  const length = (info: number) => {
    if (info < 24) return info;
    if (info > 27) throw new Error("cbor_unsupported");
    let v = 0;
    for (let i = 0; i < 1 << (info - 24); i++) v = v * 256 + b[p++];
    return v;
  };
  const item = (): unknown => {
    const head = b[p++];
    const n = length(head & 31);
    switch (head >> 5) {
      case 0: return n;
      case 2: return b.subarray(p, (p += n));
      case 3: return new TextDecoder().decode(b.subarray(p, (p += n)));
      case 4: return Array.from({ length: n }, () => item());
      case 5: {
        const o: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) { const k = String(item()); o[k] = item(); }
        return o;
      }
      default: throw new Error("cbor_unsupported");
    }
  };
  return item();
}

// ---------- the check ----------

export interface Attestation {
  appId: string;                 // "<Team ID>.<bundle id>"
  keyId: string;                 // base64, as DCAppAttestService.generateKey() returns it
  attestation: Uint8Array;       // the CBOR object from attestKey()
  clientDataHash: Uint8Array;    // SHA-256 of the one-time challenge
  allowDevelopment: boolean;     // accept Xcode/debug builds (aaguid "appattestdevelop")
  now?: Date;
}
export type AttestResult = { ok: true; publicKey: Uint8Array; development: boolean } | { ok: false; reason: string };

export async function verifyAttestation(a: Attestation): Promise<AttestResult> {
  const fail = (reason: string): AttestResult => ({ ok: false, reason });
  let obj: { fmt?: unknown; attStmt?: { x5c?: unknown }; authData?: unknown };
  try { obj = cbor(a.attestation) as typeof obj; } catch { return fail("bad_cbor"); }
  const x5c = obj.attStmt?.x5c;
  const authData = obj.authData;
  if (obj.fmt !== "apple-appattest" || !Array.isArray(x5c) || x5c.length < 2 || !(authData instanceof Uint8Array) || authData.length < 55) {
    return fail("bad_format");
  }

  // 1. The credential certificate chains up to Apple's root, and all are in date.
  let leaf: Cert, intermediate: Cert;
  try { [leaf, intermediate] = [parseCert(x5c[0] as Uint8Array), parseCert(x5c[1] as Uint8Array)]; } catch { return fail("bad_certificate"); }
  const root = parseCert(fromB64(APPLE_ROOT_CA));
  const now = a.now ?? new Date();
  if ([leaf, intermediate].some((c) => now < c.notBefore || now > c.notAfter)) return fail("certificate_expired");
  if (!(await signedBy(leaf, intermediate)) || !(await signedBy(intermediate, root))) return fail("untrusted_chain");

  // 2–4. The nonce in the certificate is SHA-256(authData || clientDataHash).
  const ext = leaf.extensions.get(NONCE_OID);
  if (!ext) return fail("no_nonce");
  let nonce: Uint8Array;
  try { nonce = inner(ext, kids(ext, kids(ext, tlv(ext, 0))[0])[0]); } catch { return fail("no_nonce"); }
  if (!same(nonce, await sha256(authData, a.clientDataHash))) return fail("nonce_mismatch");

  // 5. The key id is the SHA-256 of the credential's public key.
  const keyId = fromB64(a.keyId);
  if (!same(await sha256(leaf.point), keyId)) return fail("key_mismatch");

  // 6. The relying party is this app.
  if (!same(authData.subarray(0, 32), await sha256(enc.encode(a.appId)))) return fail("wrong_app");

  // 7. A fresh key: the counter starts at 0.
  if (new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0) !== 0) return fail("counter_not_zero");

  // 8. Production, or development when allowed.
  const aaguid = authData.subarray(37, 53);
  const development = same(aaguid, AAGUID_DEVELOPMENT);
  if (!same(aaguid, AAGUID_PRODUCTION) && !(development && a.allowDevelopment)) return fail("wrong_environment");

  // 9. The credential id is the key id.
  const idLength = (authData[53] << 8) | authData[54];
  if (!same(authData.subarray(55, 55 + idLength), keyId)) return fail("credential_mismatch");

  return { ok: true, publicKey: leaf.point, development };
}
