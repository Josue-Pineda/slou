import type { Env } from "./env";
import { balanceOf, fullName, type UserRow } from "./db";
import { cardState } from "./rules";

export const memberView = async (env: Env, m: UserRow) => ({
  id: m.id,
  publicId: m.public_id,
  name: fullName(m),
  email: m.email,
  // Reception confirms identity with the last digits; the full number stays private.
  phoneLast4: m.phone ? m.phone.slice(-4) : null,
  photoUrl: m.photo_url,
  card: cardState(await balanceOf(env, m.id)),
});
