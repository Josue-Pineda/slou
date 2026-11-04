import type { Env } from "./env";

// Program rules. Changing STAMPS_PER_REWARD does not rewrite history:
// balances are always derived from the ledger.
export const STAMPS_PER_REWARD = 8;
// Keep the ledger and implementation available while the program is paused.
export const loyaltyEnabled = (env: Env) => env.LOYALTY_ENABLED === "1";
export const MAX_ADJUST = 50;
// The studio has 6 reformers: no class can have more people.
export const STUDIO_BEDS = 6;

export function cardState(balance: number) {
  return {
    balance,
    rewardsAvailable: Math.floor(balance / STAMPS_PER_REWARD),
    progress: balance % STAMPS_PER_REWARD,
    stampsPerReward: STAMPS_PER_REWARD,
  };
}

const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isEventId = (v: unknown): v is string => typeof v === "string" && EVENT_ID.test(v);
