import { store } from "../../lib/sync.mjs";
import { authorized, json, unauthorized } from "../../lib/auth.mjs";
import { SEED_MANUAL } from "../../lib/seed.mjs";

export default async (req) => {
  if (!authorized(req)) return unauthorized();
  const s = store();
  const [consoleData, manual] = await Promise.all([
    s.get("console", { type: "json" }),
    s.get("manual", { type: "json" }),
  ]);
  return json({
    console: consoleData || { synced_at: null, orgs: [], errors: [], config: {} },
    manual: manual ? { ...manual, accounts: manual.accounts || SEED_MANUAL.accounts } : SEED_MANUAL,
  });
};

export const config = { path: "/api/data" };
