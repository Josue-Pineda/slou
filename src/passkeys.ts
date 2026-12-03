import { api, ApiError } from "./api";

// Native WebAuthn Passkeys client (no third-party client wrapper, per Modern Web Guidance).
// Uses PublicKeyCredential.getClientCapabilities(), parseCreationOptionsFromJSON(),
// parseRequestOptionsFromJSON(), credential.toJSON(), and Signal API with safe fallbacks.

type Capabilities = {
  passkeyPlatformAuthenticator?: boolean;
  conditionalGet?: boolean;
  userVerifyingPlatformAuthenticator?: boolean;
};

type PKStatic = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<Capabilities>;
  parseCreationOptionsFromJSON?: (o: unknown) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (o: unknown) => PublicKeyCredentialRequestOptions;
  signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void>;
};

const b64uToBuf = (s: string): ArrayBuffer => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
};

const bufToB64u = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

function parseCreate(json: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const pk = window.PublicKeyCredential as PKStatic | undefined;
  if (pk?.parseCreationOptionsFromJSON) return pk.parseCreationOptionsFromJSON(json);
  const user = json.user as Record<string, unknown>;
  const exclude = (json.excludeCredentials as { id: string; type: PublicKeyCredentialType; transports?: AuthenticatorTransport[] }[] | undefined) ?? [];
  return {
    ...(json as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64uToBuf(String(json.challenge)),
    user: { ...(user as unknown as PublicKeyCredentialUserEntity), id: b64uToBuf(String(user.id)) },
    excludeCredentials: exclude.map((c) => ({ ...c, id: b64uToBuf(c.id) })),
  };
}

function parseRequest(json: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const pk = window.PublicKeyCredential as PKStatic | undefined;
  if (pk?.parseRequestOptionsFromJSON) return pk.parseRequestOptionsFromJSON(json);
  const allow = (json.allowCredentials as { id: string; type: PublicKeyCredentialType; transports?: AuthenticatorTransport[] }[] | undefined) ?? [];
  return {
    ...(json as unknown as PublicKeyCredentialRequestOptions),
    challenge: b64uToBuf(String(json.challenge)),
    allowCredentials: allow.map((c) => ({ ...c, id: b64uToBuf(c.id) })),
  };
}

function serializeCredential(cred: PublicKeyCredential): Record<string, unknown> {
  const withJson = cred as PublicKeyCredential & { toJSON?: () => unknown };
  if (typeof withJson.toJSON === "function") return withJson.toJSON() as unknown as Record<string, unknown>;
  const resp = cred.response;
  if ("attestationObject" in resp) {
    const att = resp as AuthenticatorAttestationResponse;
    return {
      id: cred.id,
      rawId: bufToB64u(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
      clientExtensionResults: cred.getClientExtensionResults(),
      response: {
        clientDataJSON: bufToB64u(att.clientDataJSON),
        attestationObject: bufToB64u(att.attestationObject),
        transports: typeof att.getTransports === "function" ? att.getTransports() : [],
      },
    };
  }
  const ass = resp as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bufToB64u(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: bufToB64u(ass.clientDataJSON),
      authenticatorData: bufToB64u(ass.authenticatorData),
      signature: bufToB64u(ass.signature),
      userHandle: ass.userHandle ? bufToB64u(ass.userHandle) : null,
    },
  };
}

async function signalUnknown(rpId: string | undefined, credentialId: string | undefined) {
  if (!rpId || !credentialId) return;
  const pk = window.PublicKeyCredential as PKStatic | undefined;
  if (typeof pk?.signalUnknownCredential === "function") {
    try { await pk.signalUnknownCredential({ rpId, credentialId }); } catch { /* progressive enhancement */ }
  }
}

export async function passkeyCapabilities(): Promise<{ supported: boolean; platform: boolean; conditional: boolean }> {
  if (typeof window === "undefined" || !window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) {
    return { supported: false, platform: false, conditional: false };
  }
  const pk = window.PublicKeyCredential as PKStatic;
  try {
    if (typeof pk.getClientCapabilities === "function") {
      const caps = await pk.getClientCapabilities();
      return {
        supported: true,
        platform: Boolean(caps.passkeyPlatformAuthenticator ?? caps.userVerifyingPlatformAuthenticator),
        conditional: Boolean(caps.conditionalGet),
      };
    }
    const [platform, conditional] = await Promise.all([
      typeof pk.isUserVerifyingPlatformAuthenticatorAvailable === "function" ? pk.isUserVerifyingPlatformAuthenticatorAvailable() : Promise.resolve(false),
      typeof pk.isConditionalMediationAvailable === "function" ? pk.isConditionalMediationAvailable() : Promise.resolve(false),
    ]);
    return { supported: true, platform, conditional };
  } catch {
    return { supported: true, platform: false, conditional: false };
  }
}

export async function registerPasskey(name?: string): Promise<{ ok: true; name: string } | { ok: false; cancelled?: boolean; message: string }> {
  const { challengeId, options } = await api<{ challengeId: string; options: Record<string, unknown> }>("/auth/passkeys/register/options", {
    method: "POST",
    body: {},
  });
  const publicKey = parseCreate(options);
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.create({ publicKey });
  } catch (err) {
    const e = err as { name?: string };
    if (e?.name === "NotAllowedError" || e?.name === "AbortError") return { ok: false, cancelled: true, message: "" };
    if (e?.name === "InvalidStateError") return { ok: false, message: "Ya tienes una Passkey guardada en este dispositivo." };
    if (e?.name === "SecurityError") return { ok: false, message: "Las Passkeys solo funcionan en una conexión segura (HTTPS)." };
    return { ok: false, message: "No pudimos crear la Passkey en este dispositivo." };
  }
  if (!cred || !(cred instanceof PublicKeyCredential)) return { ok: false, cancelled: true, message: "" };
  const encoded = serializeCredential(cred);
  try {
    const res = await api<{ ok: boolean; name: string }>("/auth/passkeys/register/verify", {
      method: "POST",
      body: { challengeId, response: encoded, ...(name ? { name } : {}) },
    });
    return { ok: true, name: res.name };
  } catch (err) {
    // Orphaned passkey on the authenticator: notify password manager using server-provided rp.id.
    await signalUnknown(publicKey.rp?.id, String(encoded.id ?? ""));
    throw err;
  }
}

export async function authenticatePasskey(signal?: AbortSignal, conditional = false): Promise<{ ok: true } | { ok: false; cancelled?: boolean; message: string }> {
  const { challengeId, options } = await api<{ challengeId: string; options: Record<string, unknown> }>("/auth/passkeys/login/options", {
    method: "POST",
    body: {},
  });
  const publicKey = parseRequest(options);
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.get({
      publicKey,
      ...(signal ? { signal } : {}),
      ...(conditional ? { mediation: "conditional" as CredentialMediationRequirement } : {}),
    });
  } catch (err) {
    const e = err as { name?: string };
    if (e?.name === "NotAllowedError" || e?.name === "AbortError") return { ok: false, cancelled: true, message: "" };
    return { ok: false, message: "No pudimos iniciar sesión con Passkey." };
  }
  if (!cred || !(cred instanceof PublicKeyCredential)) return { ok: false, cancelled: true, message: "" };
  const encoded = serializeCredential(cred);
  try {
    await api("/auth/passkeys/login/verify", {
      method: "POST",
      body: { challengeId, response: encoded },
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      await signalUnknown(publicKey.rpId, String(encoded.id ?? ""));
      return { ok: false, message: "Esa Passkey ya no existe en SLOU. Inicia sesión con correo o Google." };
    }
    throw err;
  }
}
