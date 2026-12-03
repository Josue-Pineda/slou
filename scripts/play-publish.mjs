#!/usr/bin/env node
// Upload and release a signed Android App Bundle (.aab) to Google Play via
// Android Publisher API v3 using a local service-account JSON key (never logged).
//
// Usage:
//   node scripts/play-publish.mjs status
//   node scripts/play-publish.mjs publish --aab <path> --track alpha --name "0.1.15 (16)" [--notes <path>] [--draft]
//
// Credentials: PLAY_SERVICE_ACCOUNT_FILE env var, defaulting to
// ../.secrets/play-publisher/service-account.json relative to app/.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PACKAGE = "mx.com.sloustudio.app";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
const UPLOAD_API = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`;

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getAccessToken(keyPath) {
  const sa = JSON.parse(fs.readFileSync(keyPath, "utf8"));
  if (!sa.client_email || !sa.private_key) throw new Error("Service account JSON missing client_email or private_key");
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: SCOPE,
    aud: sa.token_uri || "https://oauth2.googleapis.com/token",
    iat,
    exp: iat + 3600,
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign("RSA-SHA256", Buffer.from(signingInput), sa.private_key);
  const assertion = `${signingInput}.${b64url(sig)}`;

  const res = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`OAuth token exchange failed (${res.status}): ${data.error || "unknown"} ${data.error_description || ""}`);
  }
  return data.access_token;
}

async function apiJson(token, method, url, body = undefined) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    const msg = json?.error?.message || text || `HTTP ${res.status}`;
    const err = new Error(`Play API ${method} ${url.replace(API, "")} failed (${res.status}): ${msg}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

function parseReleaseNotes(notesPath) {
  if (!notesPath) return [];
  const raw = fs.readFileSync(notesPath, "utf8").trim();
  const tagged = [...raw.matchAll(/<([a-zA-Z0-9-]+)>([\s\S]*?)<\/\1>/g)];
  if (tagged.length > 0) {
    return tagged.map((m) => ({ language: m[1], text: m[2].trim().slice(0, 500) }));
  }
  return raw ? [{ language: "es-419", text: raw.slice(0, 500) }] : [];
}

async function openEdit(token) {
  const edit = await apiJson(token, "POST", `${API}/edits`, {});
  return edit.id;
}

async function deleteEdit(token, editId) {
  await apiJson(token, "DELETE", `${API}/edits/${editId}`).catch(() => {});
}

async function main() {
  const cmd = process.argv[2];
  if (!cmd || !["status", "publish"].includes(cmd)) {
    console.error("Usage: node scripts/play-publish.mjs <status|publish> [--aab <path> --track alpha --name <label> --notes <path>]");
    process.exit(2);
  }

  const keyPath = process.env.PLAY_SERVICE_ACCOUNT_FILE || path.resolve(process.cwd(), "../.secrets/play-publisher/service-account.json");
  if (!fs.existsSync(keyPath)) {
    console.error(`Service account key not found at ${keyPath}`);
    process.exit(1);
  }

  const token = await getAccessToken(keyPath);
  const editId = await openEdit(token);

  if (cmd === "status") {
    try {
      const tracks = await apiJson(token, "GET", `${API}/edits/${editId}/tracks`);
      const summary = (tracks.tracks || []).map((t) => ({
        track: t.track,
        releases: (t.releases || []).map((r) => ({
          name: r.name,
          status: r.status,
          versionCodes: r.versionCodes,
        })),
      }));
      console.log(JSON.stringify({ package: PACKAGE, tracks: summary }, null, 2));
    } finally {
      await deleteEdit(token, editId);
    }
    return;
  }

  const aabPath = arg("aab");
  const track = arg("track") || "alpha";
  const releaseName = arg("name") || undefined;
  const notesPath = arg("notes");
  const status = hasFlag("draft") ? "draft" : "completed";
  if (!aabPath || !fs.existsSync(aabPath)) {
    await deleteEdit(token, editId);
    throw new Error(`AAB file not found: ${aabPath}`);
  }

  try {
    const aabBytes = fs.readFileSync(aabPath);
    console.log(`Uploading ${path.basename(aabPath)} (${(aabBytes.length / 1048576).toFixed(2)} MB) to edit ${editId}...`);
    const uploadRes = await fetch(`${UPLOAD_API}/edits/${editId}/bundles?uploadType=media`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(aabBytes.length),
      },
      body: aabBytes,
    });
    const uploadText = await uploadRes.text();
    const bundle = uploadText ? JSON.parse(uploadText) : null;
    if (!uploadRes.ok) {
      throw new Error(`Bundle upload failed (${uploadRes.status}): ${bundle?.error?.message || uploadText}`);
    }
    console.log(`Bundle uploaded: versionCode=${bundle.versionCode}, sha256=${bundle.sha256}`);

    const releaseNotes = parseReleaseNotes(notesPath);
    const trackBody = {
      track,
      releases: [{
        name: releaseName || String(bundle.versionCode),
        status,
        versionCodes: [String(bundle.versionCode)],
        ...(releaseNotes.length ? { releaseNotes } : {}),
      }],
    };
    const updatedTrack = await apiJson(token, "PUT", `${API}/edits/${editId}/tracks/${encodeURIComponent(track)}`, trackBody);
    console.log(`Track '${track}' updated:`, JSON.stringify(updatedTrack));

    await apiJson(token, "POST", `${API}/edits/${editId}:validate`);
    console.log("Edit validated cleanly.");

    let committed;
    let sentForReview = true;
    try {
      committed = await apiJson(token, "POST", `${API}/edits/${editId}:commit`);
    } catch (err) {
      if (err.status === 400 && /changesNotSentForReview/i.test(err.message)) {
        console.log("Managed publishing / pending review detected; committing with changesNotSentForReview=true...");
        sentForReview = false;
        committed = await apiJson(token, "POST", `${API}/edits/${editId}:commit?changesNotSentForReview=true`);
      } else {
        throw err;
      }
    }
    console.log(JSON.stringify({
      ok: true,
      package: PACKAGE,
      track,
      versionCode: bundle.versionCode,
      sha256: bundle.sha256,
      status,
      sentForReview,
      commitId: committed.id,
      expiryTimeSeconds: committed.expiryTimeSeconds,
    }, null, 2));
  } catch (err) {
    await deleteEdit(token, editId);
    throw err;
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
