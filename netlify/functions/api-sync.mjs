import { runSync } from "../../lib/sync.mjs";
import { authorized, json, unauthorized } from "../../lib/auth.mjs";

// "Sync now" button. Pulls a short window so it finishes inside the
// normal function time limit; the scheduled job does the full 62 days.
export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!authorized(req)) return unauthorized();
  const days = Math.min(Math.max(parseInt(new URL(req.url).searchParams.get("days") || "3", 10) || 3, 1), 31);
  try {
    return json(await runSync(days));
  } catch (e) {
    return json({ error: String(e.message || e) }, 500);
  }
};

export const config = { path: "/api/sync" };
