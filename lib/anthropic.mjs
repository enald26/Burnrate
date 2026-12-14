// Pulls usage and cost from the Anthropic Admin API for each Console organization.
// Docs: https://platform.claude.com/docs/en/manage-claude/usage-cost-api

const API = "https://api.anthropic.com/v1/organizations";

// Rough relative price weights per token type, used only to split a day's
// model cost between API keys in the same workspace (the cost report itself
// can only be grouped by workspace, not by key).
const WEIGHT = { in: 1, cw: 1.25, cr: 0.1, out: 5 };

export function orgsFromEnv(env = process.env) {
  const orgs = [];
  for (let i = 1; i <= 20; i++) {
    const key = env[`ORG_${i}_KEY`];
    if (key) orgs.push({ name: env[`ORG_${i}_NAME`] || `Org ${i}`, key });
  }
  return orgs;
}

async function call(key, path, params = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) {
    if (v == null) continue;
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
    else url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, {
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "user-agent": "ai-spend-dashboard/1.0",
    },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch {}
  if (!res.ok) {
    const err = new Error(`${path}: HTTP ${res.status} ${body?.error?.message || text.slice(0, 200)}`);
    err.status = res.status;
    err.code = body?.error?.details?.error_code;
    throw err;
  }
  return body;
}

async function listAll(key, path) {
  const out = [];
  let after;
  for (let i = 0; i < 50; i++) {
    const page = await call(key, path, { limit: 100, after_id: after });
    out.push(...(page.data || []));
    if (!page.has_more || !page.last_id) break;
    after = page.last_id;
  }
  return out;
}

async function report(key, path, params) {
  let limit = 31;
  for (;;) {
    try {
      const out = [];
      let page;
      do {
        const j = await call(key, path, { ...params, limit, page });
        out.push(...(j.data || []));
        page = j.has_more ? j.next_page : null;
      } while (page);
      return out;
    } catch (e) {
      if (e.code === "report_page_too_large" && limit > 1) { limit = Math.max(1, Math.floor(limit / 4)); continue; }
      throw e;
    }
  }
}

export async function fetchOrg(org, startISO) {
  const { key } = org;
  const [workspaces, apiKeys, users, cost, usage] = await Promise.all([
    listAll(key, "/workspaces").catch(() => []),
    listAll(key, "/api_keys"),
    listAll(key, "/users").catch(() => []),
    report(key, "/cost_report", { starting_at: startISO, bucket_width: "1d", "group_by[]": ["workspace_id", "description"] }),
    report(key, "/usage_report/messages", { starting_at: startISO, bucket_width: "1d", "group_by[]": ["api_key_id", "workspace_id", "model"] }),
  ]);

  const userById = Object.fromEntries(users.map((u) => [u.id, u]));
  const wsNames = Object.fromEntries(workspaces.map((w) => [w.id, w.name]));

  // Cost per day / workspace / model (USD). Amounts arrive in cents.
  const costMap = new Map();
  for (const b of cost) {
    const day = b.starting_at.slice(0, 10);
    for (const r of b.results || []) {
      const k = `${day}|${r.workspace_id || ""}|${r.model || ""}`;
      costMap.set(k, (costMap.get(k) || 0) + parseFloat(r.amount || "0") / 100);
    }
  }

  // Tokens per day / workspace / model / key.
  const usageRows = [];
  for (const b of usage) {
    const day = b.starting_at.slice(0, 10);
    for (const r of b.results || []) {
      const cw = (r.cache_creation?.ephemeral_1h_input_tokens || 0) + (r.cache_creation?.ephemeral_5m_input_tokens || 0);
      const row = {
        day, ws: r.workspace_id || "", model: r.model || "", key: r.api_key_id || "",
        in: r.uncached_input_tokens || 0, out: r.output_tokens || 0, cr: r.cache_read_input_tokens || 0, cw,
      };
      row.w = row.in * WEIGHT.in + row.cw * WEIGHT.cw + row.cr * WEIGHT.cr + row.out * WEIGHT.out;
      usageRows.push(row);
    }
  }

  // Split each day/workspace/model cost across keys by weighted tokens.
  const groups = new Map();
  for (const u of usageRows) {
    const g = `${u.day}|${u.ws}|${u.model}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(u);
  }
  const keyDay = new Map();
  const add = (day, ws, keyId, usd, u) => {
    const k = `${day}|${ws}|${keyId}`;
    const row = keyDay.get(k) || { day, ws, key: keyId, usd: 0, in: 0, out: 0, cr: 0, cw: 0 };
    row.usd += usd;
    if (u) { row.in += u.in; row.out += u.out; row.cr += u.cr; row.cw += u.cw; }
    keyDay.set(k, row);
  };
  const seen = new Set();
  for (const [g, usd] of costMap) {
    seen.add(g);
    const [day, ws] = g.split("|");
    const rows = groups.get(g) || [];
    const total = rows.reduce((s, r) => s + r.w, 0);
    if (!total) { add(day, ws, "", usd); continue; }
    for (const r of rows) add(day, ws, r.key, (usd * r.w) / total, r);
  }
  for (const [g, rows] of groups) if (!seen.has(g)) for (const r of rows) add(r.day, r.ws, r.key, 0, r);

  const costRows = [];
  for (const [k, usd] of costMap) {
    const [day, ws, model] = k.split("|");
    costRows.push({ day, ws, model, usd: round(usd) });
  }

  return {
    name: org.name,
    workspaces: wsNames,
    keys: apiKeys.map((k) => ({
      id: k.id, name: k.name, status: k.status, ws: k.workspace_id || "",
      hint: k.partial_key_hint || "", created_at: k.created_at,
      created_by: userById[k.created_by?.id]?.email || k.created_by?.id || "",
    })),
    users: users.map((u) => ({ email: u.email, name: u.name, role: u.role })),
    cost: costRows,
    keyDay: [...keyDay.values()].map((r) => ({ ...r, usd: round(r.usd) })),
  };
}

const round = (n) => Math.round(n * 10000) / 10000;
