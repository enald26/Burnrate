import { randomUUID } from "node:crypto";
import { store } from "../../lib/sync.mjs";
import { authorized, json, unauthorized } from "../../lib/auth.mjs";
import { SEED_MANUAL } from "../../lib/seed.mjs";

// Data that can't come from an API: Team plan rosters + usage CSV exports,
// and other vendor charges (Vectorize etc.) typed in from statements.
export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!authorized(req)) return unauthorized();

  let body;
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400); }

  const s = store();
  const m = (await s.get("manual", { type: "json" })) || structuredClone(SEED_MANUAL);
  m.teams ||= {};
  m.charges ||= [];

  const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);

  switch (body.action) {
    case "addCharge": {
      const amount = parseFloat(body.amount);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || "") || !isFinite(amount)) return json({ error: "Need a date and an amount" }, 400);
      m.charges.push({
        id: randomUUID(), date: body.date, vendor: str(body.vendor, 60) || "Other",
        account: str(body.account, 80), amount, currency: str(body.currency, 3).toUpperCase() || "CAD",
        note: str(body.note, 300),
      });
      break;
    }
    case "deleteCharge":
      m.charges = m.charges.filter((c) => c.id !== body.id);
      break;
    case "saveTeam": {
      const name = str(body.name, 80);
      if (!name) return json({ error: "Team name required" }, 400);
      const t = m.teams[name] || { roster: [], usage: null };
      if (Array.isArray(body.roster)) t.roster = body.roster.map((e) => str(e, 120).toLowerCase()).filter(Boolean).slice(0, 500);
      if (body.usage !== undefined) {
        t.usage = body.usage && {
          uploaded_at: new Date().toISOString(),
          period: str(body.usage.period, 60),
          rows: (body.usage.rows || []).slice(0, 2000).map((r) => ({
            email: str(r.email, 120).toLowerCase(), spend: Number(r.spend) || 0, tokens: Number(r.tokens) || 0,
            requests: Number(r.requests) || 0, former: !!r.former,
            products: (Array.isArray(r.products) ? r.products : []).slice(0, 10).map((x) => str(x, 40)),
          })),
        };
      }
      m.teams[name] = t;
      break;
    }
    case "deleteTeam":
      delete m.teams[str(body.name, 80)];
      break;
    default:
      return json({ error: "Unknown action" }, 400);
  }

  await s.setJSON("manual", m);
  return json(m);
};

export const config = { path: "/api/manual" };
