import { getStore } from "@netlify/blobs";
import { fetchOrg, orgsFromEnv } from "./anthropic.mjs";

// Strong consistency: every read sees the latest write, so back-to-back uploads
// can't overwrite each other with a stale copy.
export const store = () => getStore({ name: "ai-spend", consistency: "strong" });

// Re-pull the last `days` days for every org and merge into stored data.
export async function runSync(days) {
  const orgs = orgsFromEnv();
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const startISO = start.toISOString();
  const startDay = startISO.slice(0, 10);

  const s = store();
  const prev = (await s.get("console", { type: "json" })) || { orgs: [] };
  const prevByName = Object.fromEntries((prev.orgs || []).map((o) => [o.name, o]));

  const results = await Promise.allSettled(orgs.map((o) => fetchOrg(o, startISO)));
  const errors = [];
  const merged = orgs.map((o, i) => {
    const old = prevByName[o.name];
    const r = results[i];
    if (r.status === "rejected") {
      errors.push({ org: o.name, message: String(r.reason?.message || r.reason) });
      return old || { name: o.name, workspaces: {}, keys: [], users: [], cost: [], keyDay: [] };
    }
    const fresh = r.value;
    if (old) {
      fresh.cost = [...old.cost.filter((c) => c.day < startDay), ...fresh.cost];
      fresh.keyDay = [...old.keyDay.filter((c) => c.day < startDay), ...fresh.keyDay];
    }
    // Keep about 13 months of history.
    const cutoff = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
    fresh.cost = fresh.cost.filter((c) => c.day >= cutoff);
    fresh.keyDay = fresh.keyDay.filter((c) => c.day >= cutoff);
    return fresh;
  });

  const data = {
    synced_at: new Date().toISOString(),
    synced_days: days,
    errors,
    orgs: merged,
    config: {
      usd_to_cad: parseFloat(process.env.USD_TO_CAD || "") || null,
      tax_rate: parseFloat(process.env.TAX_RATE || "") || 0,
    },
  };
  await s.setJSON("console", data);
  return { synced_at: data.synced_at, orgs: orgs.length, errors };
}
