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
  m.console ||= {};
  m.accounts ||= structuredClone(SEED_MANUAL.accounts);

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
    case "addCharges": {
      // Bulk add (from invoice PDFs). Skips any invoice number already recorded.
      // Same invoice = same number, date and amount (older uploads may have a shortened number).
      const key = (c) => `${c.ref}|${c.date}|${Number(c.amount).toFixed(2)}`;
      const have = new Set(m.charges.filter((c) => c.ref).map(key));
      let added = 0, skipped = 0;
      for (const c of (body.charges || []).slice(0, 200)) {
        const amount = parseFloat(c.amount);
        const ref = str(c.ref, 80);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date || "") || !isFinite(amount)) { skipped++; continue; }
        const k = key({ ref, date: c.date, amount });
        if (ref && have.has(k)) { skipped++; continue; }
        m.charges.push({
          id: randomUUID(), date: c.date, vendor: str(c.vendor, 60) || "Other", account: str(c.account, 80),
          amount, currency: str(c.currency, 3).toUpperCase() || "USD", note: str(c.note, 300), ref,
        });
        if (ref) have.add(k);
        added++;
      }
      m.lastBulk = { added, skipped };
      break;
    }
    case "saveAccount": {
      const a = body.account || {};
      const clean = {
        service: str(a.service, 60), name: str(a.name, 100), login: str(a.login, 120), url: str(a.url, 300),
        role: str(a.role, 60), owner: str(a.owner, 80), access: str(a.access, 200), passwordIn: str(a.passwordIn, 120), notes: str(a.notes, 500),
      };
      if (!clean.name) return json({ error: "Account name required" }, 400);
      if (clean.url && !/^https?:\/\//i.test(clean.url)) clean.url = "https://" + clean.url;
      const i = m.accounts.findIndex((x) => x.id === a.id);
      if (i >= 0) m.accounts[i] = { ...m.accounts[i], ...clean };
      else m.accounts.push({ id: randomUUID(), ...clean });
      break;
    }
    case "deleteAccount":
      m.accounts = m.accounts.filter((x) => x.id !== body.id);
      break;
    case "setChargeTeam": {
      // Manual link from a charge to a Team card. "" = automatic, "-" = not a team plan.
      const c = m.charges.find((x) => x.id === body.id);
      if (!c) return json({ error: "Charge not found" }, 404);
      const team = str(body.team, 80);
      if (team) c.team = team; else delete c.team;
      break;
    }
    case "deleteCharge":
      m.charges = m.charges.filter((c) => c.id !== body.id);
      break;
    case "saveTeam": {
      const name = str(body.name, 80);
      if (!name) return json({ error: "Team name required" }, 400);
      const t = m.teams[name] || { roster: [], usageByMonth: {} };
      if (Array.isArray(body.roster)) t.roster = body.roster.map((e) => str(e, 120).toLowerCase()).filter(Boolean).slice(0, 500);
      if (body.fixed !== undefined) {
        const f = body.fixed || {};
        const amt = parseFloat(f.amount);
        const day = parseInt(f.day, 10);
        t.fixed = isFinite(amt) ? { amount: amt, currency: str(f.currency, 3).toUpperCase() || "CAD", day: day >= 1 && day <= 31 ? day : null, note: str(f.note, 200) } : null;
      }
      if (body.usage !== undefined) {
        // One usage upload per month, so the month menu can show any month.
        const month = /^\d{4}-\d{2}$/.test(body.month || "") ? body.month : new Date().toISOString().slice(0, 7);
        t.usageByMonth ||= {};
        if (t.usage && !Object.keys(t.usageByMonth).length) {
          const legacy = (t.usage.period || "").match(/(\d{4}-\d{2})-\d{2}/)?.[1] || (t.usage.uploaded_at || "").slice(0, 7);
          if (legacy) t.usageByMonth[legacy] = t.usage;
        }
        delete t.usage;
        if (body.usage === null) delete t.usageByMonth[month];
        else t.usageByMonth[month] = {
          uploaded_at: new Date().toISOString(),
          period: str(body.usage.period, 60),
          hasActivity: body.usage.hasActivity !== false,
          metric: str(body.usage.metric, 30),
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
    case "saveConsole": {
      // Console "Cost" CSV export, pre-aggregated in the browser per day/workspace/key/model.
      const account = str(body.account, 80);
      const from = str(body.from, 10), to = str(body.to, 10);
      if (!account || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return json({ error: "Need an account name and a date range" }, 400);
      const prev = m.console[account] || { rows: [] };
      const fresh = (body.rows || []).slice(0, 20000).map((r) => ({
        day: str(r.day, 10), ws: str(r.ws, 80), key: str(r.key, 120), keyId: str(r.keyId, 80),
        status: str(r.status, 20), model: str(r.model, 60), usd: Number(r.usd) || 0, cw: Number(r.cw) || 0,
      })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.day));
      // Replace the days this file covers, keep everything else.
      const rows = [...prev.rows.filter((r) => r.day < from || r.day > to), ...fresh];
      const uploads = [...(prev.uploads || []), { from, to, file: str(body.file, 120), at: new Date().toISOString() }].slice(-30);
      m.console[account] = { rows, uploads };
      break;
    }
    case "deleteConsole": {
      // With a month: drop only that month's days. Without: drop the account.
      const acct = str(body.account, 80);
      const month = str(body.month, 7);
      if (/^\d{4}-\d{2}$/.test(month) && m.console[acct]) {
        m.console[acct].rows = m.console[acct].rows.filter((r) => !r.day.startsWith(month));
        m.console[acct].uploads = (m.console[acct].uploads || []).filter((u) => !(u.from.startsWith(month) && u.to.startsWith(month)));
        if (!m.console[acct].rows.length) delete m.console[acct];
      } else delete m.console[acct];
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
