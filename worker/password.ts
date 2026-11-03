import { scrypt, timingSafeEqual, randomBytes } from "node:crypto";

// OWASP's 32 MiB scrypt profile avoids the Workers PBKDF2 iteration ceiling.
const derive = (password: string, salt: string) => new Promise<Uint8Array>((resolve, reject) => {
  scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
    if (error) reject(error); else resolve(key);
  });
});
const hex = (value: Uint8Array) => Array.from(value, (b) => b.toString(16).padStart(2, "0")).join("");
export const validPassword = (value: unknown): value is string =>
  typeof value === "string" && [...value].length >= 15 && [...value].length <= 128;
export async function hashPassword(password: string) {
  const salt = hex(randomBytes(16));
  return `scrypt:32768:8:3:${salt}:${hex(await derive(password, salt))}`;
}
export async function verifyPassword(password: string, encoded: string | null) {
  const parts = encoded?.split(":");
  const valid = parts?.length === 6 && parts.slice(0, 4).join(":") === "scrypt:32768:8:3" && /^[a-f0-9]{32}$/.test(parts[4]) && /^[a-f0-9]{128}$/.test(parts[5]);
  // Missing accounts still pay the same derivation cost and return the same error.
  const key = await derive(password, valid ? parts[4] : "00000000000000000000000000000000");
  const expected = Uint8Array.from((valid ? parts[5] : "00".repeat(64)).match(/../g)!, (b) => parseInt(b, 16));
  return timingSafeEqual(key, expected) && !!valid;
}
