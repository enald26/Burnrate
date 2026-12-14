(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const usd = (n) => "US$" + (n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (n, cur) => (cur === "USD" ? "US$" : "CA$") + (n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const tok = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(0) + "k" : String(n || 0));
  const todayUTC = () => new Date().toISOString().slice(0, 10);
  const addDays = (day, n) => { const d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const daysInMonth = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
  const PALETTE = ["#2f5d8a", "#c26a2e", "#3f8f62", "#8a4f9e", "#b8963a", "#4f8fa8", "#a8454f", "#6b7a3a"];

  const session = {
    get() { try { return sessionStorage.getItem("dashPw") || ""; } catch { return ""; } },
    set(v) { try { sessionStorage.setItem("dashPw", v); } catch {} },
    clear() { try { sessionStorage.removeItem("dashPw"); } catch {} },
  };
  let password = session.get();
  let DATA = null;
  let chart = null;
  let teamCharts = [];
  const openCards = new Set();     // team cards expanded in "Add data"
  const openRows = new Set();      // team rows expanded in "Overview"

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { "content-type": "application/json", "x-dashboard-password": password, ...(opts.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { const e = new Error("unauthorized"); e.auth = true; throw e; }
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
  }

  // ---------- login ----------
  function showLogin(msg = "") {
    $("#app").classList.add("hidden");
    $("#login").classList.remove("hidden");
    $("#loginErr").textContent = msg;
    $("#pw").focus();
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    password = $("#pw").value;
    await load(true);
  });
  $("#logoutBtn").addEventListener("click", () => { session.clear(); password = ""; $("#pw").value = ""; showLogin(); });

  async function load(fromLogin = false) {
    try {
      DATA = await api("/api/data");
      session.set(password);
      $("#login").classList.add("hidden");
      $("#app").classList.remove("hidden");
      buildMonthPicker();
      render();
      let tab = "overview";
      try { tab = sessionStorage.getItem("dashTab") || "overview"; } catch {}
      if (!["overview", "data", "accounts"].includes(tab)) tab = "overview";
      showTab(tab);
    } catch (e) {
      if (e.auth) showLogin(fromLogin ? "Wrong password." : "");
      else showLogin("Couldn't load data: " + e.message);
    }
  }

  // ---------- sync ----------
  $("#syncBtn").addEventListener("click", async () => {
    const btn = $("#syncBtn");
    btn.disabled = true; btn.textContent = "Syncing…";
    try {
      const r = await api("/api/sync?days=3", { method: "POST" });
      DATA = await api("/api/data");
      buildMonthPicker(); render();
      if (r.errors?.length) alert("Synced with errors:\n" + r.errors.map((x) => `${x.org}: ${x.message}`).join("\n"));
    } catch (e) {
      alert("Sync failed: " + e.message);
    } finally {
      btn.disabled = false; btn.textContent = "Sync now";
    }
  });

  // ---------- month picker ----------
  function buildMonthPicker() {
    const sel = $("#month");
    const prev = sel.value;
    const months = new Set([todayUTC().slice(0, 7)]);
    for (const o of consoleOrgs()) for (const c of o.cost) months.add(c.day.slice(0, 7));
    for (const c of DATA.manual.charges || []) months.add(c.date.slice(0, 7));
    for (const t of Object.values(DATA.manual.teams || {})) for (const m of Object.keys(t.usageByMonth || {})) months.add(m);
    const list = [...months].sort().reverse();
    sel.innerHTML = list.map((m) => `<option value="${m}">${new Date(m + "-01T00:00:00Z").toLocaleString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })}</option>`).join("");
    sel.value = list.includes(prev) ? prev : list[0];
  }
  $("#month").addEventListener("change", render);

  // Uploaded Console CSVs become extra "orgs" so the chart, KPIs and tables include them.
  function consoleOrgs() {
    const api = DATA.console.orgs || [];
    const names = new Set(api.map((o) => o.name));
    const up = Object.entries(DATA.manual.console || {}).filter(([n]) => !names.has(n)).map(([name, c]) => {
      const cost = new Map(), keyDay = new Map(), keys = new Map();
      for (const r of c.rows) {
        const ck = `${r.day}|${r.ws}|${r.model}`;
        cost.set(ck, (cost.get(ck) || 0) + r.usd);
        const kk = `${r.day}|${r.ws}|${r.keyId || r.key}`;
        const kd = keyDay.get(kk) || { day: r.day, ws: r.ws, key: r.keyId || r.key, usd: 0, in: 0, out: 0, cr: 0, cw: 0, cwUsd: 0 };
        kd.usd += r.usd; kd.cwUsd += r.cw;
        keyDay.set(kk, kd);
        if (r.key && !keys.has(r.keyId || r.key)) keys.set(r.keyId || r.key, { id: r.keyId || r.key, name: r.key, status: r.status || "active", ws: r.ws, hint: "", created_by: "" });
      }
      const ws = {};
      for (const r of c.rows) ws[r.ws] = r.ws || "Default";
      return {
        name, uploaded: true, workspaces: ws, keys: [...keys.values()], users: [],
        cost: [...cost].map(([k, usd]) => { const [day, w, model] = k.split("|"); return { day, ws: w, model: model === "--" ? "" : model, usd }; }),
        keyDay: [...keyDay.values()],
        cwByDay: c.rows.reduce((m, r) => (m[r.day] = (m[r.day] || 0) + r.cw, m), {}),
      };
    });
    return [...api, ...up];
  }

  // ---------- render ----------
  function render() {
    const month = $("#month").value;
    const C = { ...DATA.console, orgs: consoleOrgs() };
    const cfg = C.config || {};
    const cad = (n) => (cfg.usd_to_cad ? money(n * cfg.usd_to_cad * (1 + (cfg.tax_rate || 0)), "CAD") : null);

    // header + errors
    const nUp = Object.keys(DATA.manual.console || {}).length;
    $("#syncInfo").textContent = (C.synced_at
      ? `Last API sync ${new Date(C.synced_at).toLocaleString()} · ${(DATA.console.orgs || []).length} connected org(s)`
      : "No Console org connected by API") + (nUp ? ` · ${nUp} Console account(s) from uploads` : "");
    $("#banner").innerHTML = (C.errors || []).map((e) => `<div class="bar"><b>${esc(e.org)}:</b> ${esc(e.message)}</div>`).join("");

    // daily totals per org for this month
    const today = todayUTC();
    const isCurrent = month === today.slice(0, 7);
    const lastDay = isCurrent ? today : `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
    const days = [];
    for (let d = `${month}-01`; d <= lastDay; d = addDays(d, 1)) days.push(d);

    const perOrgDay = C.orgs.map((o) => {
      const m = new Map(days.map((d) => [d, 0]));
      for (const c of o.cost) if (m.has(c.day)) m.set(c.day, m.get(c.day) + c.usd);
      return { name: o.name, map: m };
    });
    const dayTotal = (d) => perOrgDay.reduce((s, o) => s + (o.map.get(d) || 0), 0);
    const mtd = days.reduce((s, d) => s + dayTotal(d), 0);

    // trailing totals from all data (cross month)
    const allByDay = new Map();
    for (const o of C.orgs) for (const c of o.cost) allByDay.set(c.day, (allByDay.get(c.day) || 0) + c.usd);
    const yday = addDays(today, -1);
    let avg7 = 0;
    for (let i = 1; i <= 7; i++) avg7 += allByDay.get(addDays(today, -i)) || 0;
    avg7 /= 7;

    const prevMonth = addDays(`${month}-01`, -1).slice(0, 7);
    let prevTotal = 0, prevHas = false;
    for (const [d, v] of allByDay) if (d.startsWith(prevMonth)) { prevTotal += v; prevHas = true; }
    const lastMonthTxt = prevHas ? `Last month ${usd(prevTotal)}` : "No data for last month";

    // ---- everything in CAD (estimates for USD amounts) ----
    const rate = cfg.usd_to_cad || 1.45;          // USD → CAD as AMEX actually charges (incl. FX fee; Nov statement averaged ~1.45)
    const hst = cfg.tax_rate != null && cfg.tax_rate !== 0 ? cfg.tax_rate : 0.13; // HST on Anthropic Console top-ups
    const toCAD = (amt, cur) => (cur === "USD" ? amt * rate : amt);
    const consoleCAD = (u) => u * rate * (1 + hst);
    const monthName = $("#month").selectedOptions[0]?.textContent || month;

    const charges = (DATA.manual.charges || []).filter((c) => c.date.startsWith(month));
    const isVectorize = (c) => /vectorize|hindsight/i.test(c.vendor + " " + c.account);
    const teamCh = charges.filter((c) => chargeTeam(c));
    const vecCh = charges.filter((c) => !chargeTeam(c) && isVectorize(c));
    const othCh = charges.filter((c) => !chargeTeam(c) && !isVectorize(c));
    const sumCAD = (list) => list.reduce((a, c) => a + toCAD(c.amount, c.currency), 0);

    // Team plans: what was billed; in the current month, teams not billed yet count at their fixed price.
    let teamBilled = 0, teamExpected = 0, teamsPending = [];
    for (const [n, t] of Object.entries(DATA.manual.teams || {})) {
      const b = teamCh.filter((c) => chargeTeam(c) === n);
      teamBilled += sumCAD(b);
      if (isCurrent && teamBillPending(n, t, month)) { const f = teamFixed(n, t); teamExpected += toCAD(f.amount, f.currency); teamsPending.push(n); }
    }

    const parts = [
      { name: "Console (API & agents)", cad: consoleCAD(mtd), note: `${usd(mtd)} usage + HST` },
      { name: "Claude Team plans", cad: teamBilled + teamExpected, note: teamExpected ? `${money(teamBilled, "CAD")} billed + ${money(teamExpected, "CAD")} not billed yet` : `${teamCh.length} invoice${teamCh.length === 1 ? "" : "s"}` },
      { name: "Vectorize (Hindsight)", cad: sumCAD(vecCh), note: `${vecCh.length} charge${vecCh.length === 1 ? "" : "s"}` },
      { name: "Other charges", cad: sumCAD(othCh), note: `${othCh.length} charge${othCh.length === 1 ? "" : "s"}` },
    ];
    const grand = parts.reduce((a, p) => a + p.cad, 0);

    const kpis = [];
    kpis.push({ label: `Total AI spend · ${monthName}`, value: "≈ " + money(grand, "CAD"), sub: isCurrent ? "Month to date, all sources" : "All sources", big: true });
    if (isCurrent) {
      const remaining = daysInMonth(month) - days.length;
      const proj = mtd + avg7 * remaining;
      kpis.push({ label: "Console (API & agents)", value: usd(mtd), sub: `Projected ${usd(proj)} by month end · yesterday ${usd(allByDay.get(yday) || 0)}` });
    } else {
      kpis.push({ label: "Console (API & agents)", value: usd(mtd), sub: `${usd(mtd / Math.max(days.length, 1))} per day · ${lastMonthTxt}` });
    }
    kpis.push({ label: "Claude Team plans", value: money(teamBilled + teamExpected, "CAD"), sub: teamsPending.length ? `${teamsPending.length} not billed yet this month` : `${teamCh.length} invoice${teamCh.length === 1 ? "" : "s"}` });
    kpis.push({ label: "Vectorize & other", value: money(sumCAD(vecCh) + sumCAD(othCh), "CAD"), sub: `${vecCh.length + othCh.length} charge${vecCh.length + othCh.length === 1 ? "" : "s"}` });
    $("#kpis").innerHTML = kpis.map((k) => `<div class="kpi${k.big ? " big" : ""}"><div class="label">${esc(k.label)}</div><div class="value">${esc(k.value)}</div><div class="sub">${esc(k.sub || "")}</div></div>`).join("");

    $("#breakdownNote").textContent = `CAD, ${monthName}`;
    $("#breakdown").innerHTML = `<tbody>` + parts.map((p) => `<tr>
        <td><b>${esc(p.name)}</b><div class="small muted">${esc(p.note)}</div></td>
        <td class="num">${money(p.cad, "CAD")}</td>
        <td class="bar-cell"><div class="bar" style="width:${grand ? Math.round((p.cad / grand) * 100) : 0}%"></div></td>
        <td class="num muted">${grand ? Math.round((p.cad / grand) * 100) : 0}%</td></tr>`).join("") +
      `<tr class="total"><td>Total</td><td class="num">${money(grand, "CAD")}</td><td></td><td></td></tr></tbody>`;

    renderChart(days, perOrgDay);
    renderOrgTable(month);
    renderModelTable(month);
    const keyFlags = renderKeyTable(month);
    renderAlerts(allByDay, keyFlags, month);
    renderConsoleUploads();
    renderAccounts();
    renderTeams();
    renderCharges(month);
  }

  function renderChart(days, perOrgDay) {
    const ink = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim();
    const grid = getComputedStyle(document.documentElement).getPropertyValue("--line").trim();
    const cfg = {
      type: "bar",
      data: {
        labels: days.map((d) => d.slice(5)),
        datasets: perOrgDay.map((o, i) => ({ label: o.name, data: days.map((d) => +(o.map.get(d) || 0).toFixed(2)), backgroundColor: PALETTE[i % PALETTE.length], borderRadius: 2 })),
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        scales: {
          x: { stacked: true, ticks: { color: ink, maxRotation: 0, autoSkip: true }, grid: { display: false } },
          y: { stacked: true, ticks: { color: ink, callback: (v) => "$" + v }, grid: { color: grid } },
        },
        plugins: {
          legend: { labels: { color: ink, boxWidth: 12 } },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${usd(c.parsed.y)}`, footer: (items) => "Total: " + usd(items.reduce((s, i) => s + i.parsed.y, 0)) } },
        },
      },
    };
    if (typeof Chart === "undefined") return;
    if (chart) chart.destroy();
    chart = new Chart($("#dailyChart"), cfg);
  }

  function renderOrgTable(month) {
    let html = `<thead><tr><th>Organization / workspace</th><th class="num">Spend</th><th class="num">Share</th></tr></thead><tbody>`;
    const rows = [];
    let total = 0;
    for (const o of consoleOrgs()) {
      const ws = new Map();
      for (const c of o.cost) if (c.day.startsWith(month)) ws.set(c.ws, (ws.get(c.ws) || 0) + c.usd);
      const sum = [...ws.values()].reduce((a, b) => a + b, 0);
      total += sum;
      rows.push({ o, ws, sum });
    }
    rows.sort((a, b) => b.sum - a.sum);
    for (const { o, ws, sum } of rows) {
      html += `<tr><td><b>${esc(o.name)}</b></td><td class="num"><b>${usd(sum)}</b></td><td class="num">${total ? Math.round((sum / total) * 100) : 0}%</td></tr>`;
      if (ws.size > 1 || (ws.size === 1 && [...ws.keys()][0] !== "")) {
        for (const [id, v] of [...ws].sort((a, b) => b[1] - a[1])) {
          html += `<tr class="sub"><td>&nbsp;&nbsp;${esc(o.workspaces[id] || (id ? id : "Default workspace"))}</td><td class="num">${usd(v)}</td><td></td></tr>`;
        }
      }
    }
    html += `<tr class="total"><td>Total</td><td class="num">${usd(total)}</td><td></td></tr></tbody>`;
    $("#orgTable").innerHTML = html;
  }

  function renderModelTable(month) {
    const m = new Map();
    for (const o of consoleOrgs()) for (const c of o.cost) if (c.day.startsWith(month)) {
      const k = c.model || "Other (search, code execution, etc.)";
      m.set(k, (m.get(k) || 0) + c.usd);
    }
    const rows = [...m].sort((a, b) => b[1] - a[1]);
    $("#modelTable").innerHTML = `<thead><tr><th>Model</th><th class="num">Spend</th></tr></thead><tbody>` +
      (rows.length ? rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${usd(v)}</td></tr>`).join("") : `<tr><td colspan="2" class="muted">No data for this month.</td></tr>`) + `</tbody>`;
  }

  function renderKeyTable(month) {
    const today = todayUTC();
    const flags = [];
    const rows = [];
    for (const o of consoleOrgs()) {
      const agg = new Map();
      const last = new Map();
      for (const r of o.keyDay) {
        if (r.in + r.out + r.cr + r.cw > 0 || r.usd > 0) if (!last.has(r.key) || last.get(r.key) < r.day) last.set(r.key, r.day);
        if (!r.day.startsWith(month)) continue;
        const a = agg.get(r.key) || { usd: 0, tokens: 0 };
        a.usd += r.usd; a.tokens += r.in + r.out + r.cr + r.cw;
        agg.set(r.key, a);
      }
      const known = new Set(o.keys.map((k) => k.id));
      for (const k of o.keys) {
        const a = agg.get(k.id) || { usd: 0, tokens: 0 };
        const lastDay = last.get(k.id) || null;
        const idle = k.status === "active" && (!lastDay || lastDay < addDays(today, -14));
        if (idle) flags.push(`“${k.name}” (${o.name.replace(/ Console$/, "")})`);
        rows.push({ org: o.name, name: k.name, hint: k.hint, ws: o.workspaces[k.ws] || (k.ws ? k.ws : "Default"), who: k.created_by, status: k.status, idle, lastDay, ...a });
      }
      for (const [id, a] of agg) if (!known.has(id)) {
        rows.push({ org: o.name, name: id ? `Deleted key (${id.slice(-6)})` : "No key (Console workbench / other)", hint: "", ws: "", who: "", status: id ? "deleted" : "", idle: false, lastDay: last.get(id) || null, ...a });
      }
    }
    rows.sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);
    $("#keyTable").innerHTML = `<thead><tr><th>Org</th><th>Key</th><th>Workspace</th><th>Created by</th><th class="num">Est. spend</th><th class="num">Tokens</th><th>Last used</th><th>Status</th></tr></thead><tbody>` +
      (rows.length ? rows.map((r) => `<tr>
        <td>${esc(r.org)}</td>
        <td>${esc(r.name)}${r.hint ? ` <span class="muted small">${esc(r.hint)}</span>` : ""}</td>
        <td>${esc(r.ws)}</td><td>${esc(r.who)}</td>
        <td class="num">${usd(r.usd)}</td><td class="num">${r.tokens ? tok(r.tokens) : "—"}</td>
        <td>${esc(r.lastDay || "—")}</td>
        <td>${r.idle ? '<span class="tag warn">idle</span>' : r.status === "active" ? '<span class="tag ok">active</span>' : esc(r.status)}</td>
      </tr>`).join("") : `<tr><td colspan="8" class="muted">No keys yet. Sync first.</td></tr>`) + `</tbody>`;
    return flags;
  }

  function renderAlerts(allByDay, keyFlags, month) {
    const items = [];
    // Duplicate charges (same vendor, amount and day, without distinct invoice numbers)
    const seen = new Map();
    for (const c of DATA.manual.charges || []) {
      if (!c.date.startsWith(month)) continue;
      const k = `${c.date}|${c.vendor.toLowerCase()}|${c.amount}|${c.currency}`;
      const e = seen.get(k) || { n: 0, c, refs: new Set() };
      e.n++;
      if (c.ref) e.refs.add(c.ref);
      seen.set(k, e);
    }
    for (const { n, c, refs } of seen.values()) if (n > 1 && refs.size < n) items.push({ w: 3, t: `Possible duplicate charge: ${n} × ${money(c.amount, c.currency)} from ${c.vendor} on ${c.date}.` });

    // Cache writes dominating Console cost → the agents' prompt cache expires between runs.
    const cacheHeavy = [];
    for (const o of consoleOrgs()) {
      if (!o.cwByDay) continue;
      let cw = 0, tot = 0;
      for (const [d, v] of Object.entries(o.cwByDay)) if (d.startsWith(month)) cw += v;
      for (const c of o.cost) if (c.day.startsWith(month)) tot += c.usd;
      if (tot > 20 && cw / tot > 0.5) cacheHeavy.push({ o: o.name.replace(/ Console$/, ""), pct: Math.round((cw / tot) * 100), cw });
    }
    if (cacheHeavy.length) items.push({ w: 2, t: `Prompt-cache writes are most of the Console cost (${cacheHeavy.map((x) => `${x.o} ${x.pct}%`).join(", ")}; ${usd(cacheHeavy.reduce((a, x) => a + x.cw, 0))}). The agents' cache expires between runs; fixing that could cut Console cost a lot.` });

    // Biggest spike days (top 2), only with a full week of history.
    const spikes = [];
    for (const o of consoleOrgs()) {
      const byDay = new Map();
      for (const c of o.cost) byDay.set(c.day, (byDay.get(c.day) || 0) + c.usd);
      const first = [...byDay.keys()].sort()[0];
      for (const [d, v] of byDay) {
        if (!d.startsWith(month) || addDays(d, -7) < first) continue;
        let base = 0;
        for (let i = 1; i <= 7; i++) base += byDay.get(addDays(d, -i)) || 0;
        base /= 7;
        if (v > 20 && base > 0 && v > 2 * base) spikes.push({ o: o.name.replace(/ Console$/, ""), d, v, r: v / base });
      }
    }
    spikes.sort((a, b) => b.v - a.v);
    if (spikes.length) items.push({ w: 1, t: `Spend spikes: ${spikes.slice(0, 3).map((x) => `${x.o} ${usd(x.v)} on ${x.d.slice(5)} (${x.r.toFixed(1)}× normal)`).join("; ")}${spikes.length > 3 ? ` and ${spikes.length - 3} more` : ""}.` });

    // Team plans with no invoice for a finished month.
    if (month < todayUTC().slice(0, 7)) {
      const missing = Object.keys(DATA.manual.teams || {}).filter((n) => teamFixed(n, DATA.manual.teams[n]) && !teamCharges(n, month).length);
      if (missing.length) items.push({ w: 1, t: `No invoice uploaded for: ${missing.join(", ")}.` });
    }

    if (keyFlags.length) items.push({ w: 0, t: `Unused API keys still active: ${keyFlags.join(", ")}. Consider disabling them.` });

    items.sort((a, b) => b.w - a.w);
    $("#alerts").innerHTML = items.length ? items.map((i) => `<li>${esc(i.t)}</li>`).join("") : `<li class="muted">Nothing needs attention.</li>`;
  }

  // ---------- teams ----------
  // Starting values from the November card statement; edit on each card.
  const FIXED_DEFAULTS = {
    "Robuso Ventures": { amount: 232.35, currency: "CAD", day: 22, note: "Team plan (Nov: 6 seats, 1 empty)" },
    "Big Wave Media & Verified Digital": { amount: 739.90, currency: "CAD", day: 25, note: "Big Wave org, 15 seats (Nov: 12 seats CA$623.73)" },
    "Big Wave Media": { amount: 739.90, currency: "CAD", day: 25, note: "15 seats (Nov: 12 seats CA$623.73)" },
    "Overmind v3": { amount: 79.10, currency: "CAD", day: 4, note: "Team plan, 2 seats" },
    "OTM Agent": { amount: 31.64, currency: "CAD", day: 28, note: "Pro plan, otm@bigwavemedia.io" },
  };
  // Link a charge to a team: a manual pick on the charge wins; otherwise match the account name
  // ("Robuso Ventures Inc." → "Robuso Ventures", "Big Wave Media" / "Verified Digital" → "Big Wave Media & Verified Digital").
  const norm = (x) => String(x || "").toLowerCase().replace(/\b(inc|llc|ltd|corp|co|team|organization|org)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  function chargeTeam(c) {
    if (c.team === "-") return null;
    if (c.team && (DATA.manual.teams || {})[c.team]) return c.team;
    const acct = norm(c.account);
    if (!acct) return null;
    for (const name of Object.keys(DATA.manual.teams || {})) {
      const parts = name.split(/&|\+|,| and /i).map(norm).filter(Boolean);
      if (parts.some((p) => acct === p || acct.startsWith(p + " ") || p.startsWith(acct + " ") || acct.includes(p))) return name;
    }
    return null;
  }
  const teamCharges = (name, month) => (DATA.manual.charges || []).filter((c) => c.date.startsWith(month) && chargeTeam(c) === name);
  // Is this month's regular bill still to come? (No invoice on/after billing day − 3.)
  function teamBillPending(name, t, month) {
    const f = teamFixed(name, t);
    if (!f) return false;
    const day = f.day || 1;
    return !teamCharges(name, month).some((c) => +c.date.slice(8, 10) >= day - 3);
  }
  const teamFixed = (name, t) => (t.fixed !== undefined ? t.fixed : FIXED_DEFAULTS[name] || null);

  function teamUsage(t, month) {
    if (t.usageByMonth?.[month]) return t.usageByMonth[month];
    if (t.usage) {
      const m = (t.usage.period || "").match(/(\d{4}-\d{2})-\d{2}/)?.[1] || (t.usage.uploaded_at || "").slice(0, 7);
      if (m === month) return t.usage;
    }
    return null;
  }

  function renderTeams() {
    const teams = DATA.manual.teams || {};
    const month = $("#month").value;
    const monthName = $("#month").selectedOptions[0]?.textContent || month;
    // Monthly totals across all Team plans: fixed (expected) vs billed (invoices this month).
    {
      const rowsT = Object.entries(teams).map(([n, t]) => {
        const f = teamFixed(n, t);
        const b = teamCharges(n, month);
        const billedBy = {};
        for (const c of b) billedBy[c.currency] = (billedBy[c.currency] || 0) + c.amount;
        return { n, f, b, billedBy };
      });
      const sum = (pick) => { const o = {}; for (const r of rowsT) for (const [cur, v] of Object.entries(pick(r))) o[cur] = (o[cur] || 0) + v; return o; };
      const fmt = (o) => Object.entries(o).filter(([, v]) => v).map(([cur, v]) => money(v, cur)).join(" + ") || "—";
      const fixedT = sum((r) => (r.f ? { [r.f.currency]: r.f.amount } : {}));
      const billedT = sum((r) => r.billedBy);
      const active = (n, t) => {
        const u = teamUsage(t, month);
        if (!u || u.hasActivity === false || !t.roster.length) return null;
        const used = new Set(u.rows.filter((r) => r.requests > 0 || r.tokens > 0 || r.spend > 0).map((r) => r.email));
        return { n: t.roster.filter((e) => used.has(e)).length, of: t.roster.length, u };
      };
      $("#teamTotals").innerHTML = `<thead><tr><th>Team plan</th><th class="num">Fixed / month</th><th class="num">Billed in ${esc(monthName)}</th><th class="num">Active seats</th><th></th></tr></thead><tbody>` +
        rowsT.map((r) => {
          const a = active(r.n, teams[r.n]);
          const open = openRows.has(r.n);
          const members = a ? [...a.u.rows].sort((x, y) => (y.requests || 0) - (x.requests || 0) || (y.spend || 0) - (x.spend || 0)) : [];
          const max = Math.max(1, ...members.map((m) => m.requests || 0));
          return `<tr class="clickable" data-row="${esc(r.n)}">
              <td><span class="caret">${a ? (open ? "▾" : "▸") : ""}</span> ${esc(r.n)}</td>
              <td class="num">${r.f ? money(r.f.amount, r.f.currency) : '<span class="muted">not set</span>'}</td>
              <td class="num">${r.b.length ? fmt(r.billedBy) : ""}${teamBillPending(r.n, teams[r.n], month) && month >= todayUTC().slice(0, 7) ? `<div class="small muted">${money(r.f.amount, r.f.currency)} due ~${r.f.day || "?"}</div>` : !r.b.length ? '<span class="muted">none</span>' : ""}</td>
              <td class="num">${a ? `${a.n} / ${a.of}` : '<span class="muted">—</span>'}</td>
              <td class="small muted">${a ? esc(a.u.metric || "requests") : ""}</td></tr>` +
            (a && open ? `<tr class="detail"><td colspan="5"><table class="members">${members.map((m) => `<tr>
                <td>${esc(m.email)}</td>
                <td class="bar-cell"><div class="bar" style="width:${Math.round(((m.requests || 0) / max) * 100)}%"></div></td>
                <td class="num">${m.requests ? m.requests.toLocaleString() : "—"}</td></tr>`).join("")}
              ${teams[r.n].roster.filter((e) => !members.some((m) => m.email === e)).map((e) => `<tr><td>${esc(e)}</td><td></td><td class="num muted">0</td></tr>`).join("")}</table></td></tr>` : "");
        }).join("") +
        `<tr class="total"><td>Total</td><td class="num">${fmt(fixedT)}</td><td class="num">${fmt(billedT)}</td><td></td><td></td></tr></tbody>`;
      $("#teamTotals").querySelectorAll("tr[data-row]").forEach((tr) => tr.addEventListener("click", () => {
        const n = tr.dataset.row;
        openRows.has(n) ? openRows.delete(n) : openRows.add(n);
        renderTeams();
      }));
    }

    const box = $("#teams");
    teamCharts.forEach((c) => c.destroy());
    teamCharts = [];
    box.innerHTML = "";
    for (const [name, t0] of Object.entries(teams)) {
      const t = { ...t0, usage: teamUsage(t0, month) };
      const fx = teamFixed(name, t0);
      const billed = teamCharges(name, month);
      const usage = new Map((t.usage?.rows || []).map((r) => [r.email, r]));
      const emails = [...new Set([...t.roster, ...usage.keys()])];
      const rows = emails.map((e) => ({ email: e, inRoster: t.roster.includes(e), ...(usage.get(e) || { spend: 0, tokens: 0, requests: 0, products: [] }) }))
        .sort((a, b) => b.spend - a.spend || (b.requests || 0) - (a.requests || 0) || b.tokens - a.tokens);
      const el = document.createElement("div");
      el.className = "team";
      el.innerHTML = `
        <div class="team-head">
          <h2 class="team-toggle" title="Show / hide">${openCards.has(name) ? "▾" : "▸"} ${esc(name)} <span class="muted small">· ${t.roster.length} seat${t.roster.length === 1 ? "" : "s"}${t.usage ? ` · usage ${esc(t.usage.period || monthName)} (uploaded ${new Date(t.usage.uploaded_at).toLocaleDateString()})` : ` · no usage uploaded for ${esc(monthName)}`}</span></h2>
          <div class="inline-form team-actions${openCards.has(name) ? "" : " hidden"}" style="margin:0">
            <input type="file" accept=".csv,text/csv" hidden><button type="button" class="ghost upload">Upload usage CSV</button><button type="button" class="ghost paste">Paste members</button>${t.usage ? '<button type="button" class="link clear">Clear this month</button>' : ""}
            <button type="button" class="link del">Remove team</button>
          </div>
        </div>
        <div class="team-body${openCards.has(name) ? "" : " hidden"}">
        <div class="fixed-line">
          <span class="tag ok">Fixed</span>
          ${fx ? `<b>${money(fx.amount, fx.currency)}/month</b>${fx.day ? ` <span class="small">· billed ~${fx.day}${["th","st","nd","rd"][(fx.day % 10 < 4 && Math.floor(fx.day / 10) !== 1) ? fx.day % 10 : 0]}</span>` : ""} <span class="muted small">${esc(fx.note || "")}</span>` : '<span class="muted small">No monthly cost set</span>'}
          <button type="button" class="link fixed-edit">Edit</button>
        </div>
        <div class="fixed-line">
          <span class="tag ${billed.length ? "ok" : "warn"}">Billed</span>
          ${billed.length
            ? billed.map((c) => `<span>${money(c.amount, c.currency)} on ${esc(c.date.slice(5))}${c.ref ? ` <span class="muted small">${esc(c.ref)}</span>` : ""}</span>`).join(" · ")
              + (fx && !teamBillPending(name, t0, month) && billed.every((c) => c.currency === fx.currency) ? (() => { const d = billed.reduce((a, c) => a + c.amount, 0) - fx.amount; return Math.abs(d) > 1 ? ` <span class="tag warn">${d > 0 ? "+" : ""}${money(d, fx.currency)} vs fixed</span>` : ""; })() : "")
            : `<span class="muted small">No invoice for ${esc(monthName)} yet. Upload it under "Invoices &amp; charges" and link it to this team.</span>`}
        </div>
        <div class="paste-box hidden">
          <div class="muted small">Copy the <b>Members</b> list from claude.ai → Analytics (click <b>See all</b> first) and paste it here. Each email with the number next to it (Chats, Requests…) is picked up. Saved for ${esc(monthName)}.</div>
          <textarea class="paste-text" placeholder="judy@robusoventures.com    54&#10;enald@robusoventures.com    15"></textarea>
          <div class="inline-form" style="margin:6px 0 0">
            <input class="paste-label" value="Chats" maxlength="30" title="What the number means" style="width:140px">
            <button type="button" class="paste-save">Save for ${esc(monthName)}</button>
            <button type="button" class="link paste-cancel">Cancel</button>
          </div>
        </div>
        <div class="team-grid">
          <div>
            <div class="muted small">Seats (one email per line)</div>
            <textarea class="roster">${esc(t.roster.join("\n"))}</textarea>
            <button type="button" class="ghost save" style="margin-top:6px">Save seats</button>
          </div>
          <div>
          ${t.usage ? '<div class="team-chart"><canvas></canvas></div>' : ""}
          <div class="table-wrap"><table>
            <thead><tr><th>Member</th><th class="num">${esc(t.usage?.metric || "Requests")}</th><th class="num">Tokens</th><th class="num">Extra spend</th><th>Products</th><th></th></tr></thead>
            <tbody>${rows.length ? rows.map((r) => `<tr><td>${esc(r.email)}</td><td class="num">${r.requests ? r.requests.toLocaleString() : "—"}</td><td class="num">${r.tokens ? tok(r.tokens) : "—"}</td><td class="num">${r.spend ? usd(r.spend) : "—"}</td><td class="small muted wrap">${esc((r.products || []).join(", "))}</td><td>${
              !t.usage ? "" : !r.inRoster ? '<span class="tag warn">not on seat list</span>'
                : t.usage.hasActivity === false ? (r.spend > 0 ? '<span class="tag ok">extra spend</span>' : '<span class="muted small">no extra spend</span>')
                : (r.requests || 0) > 0 && r.requests < 5 ? '<span class="tag warn">barely used</span>' : r.spend > 0 || r.tokens > 0 || r.requests > 0 ? '<span class="tag ok">active</span>' : '<span class="tag warn">no usage</span>'
            }</td></tr>`).join("") : `<tr><td colspan="6" class="muted">Add seats on the left.</td></tr>`}</tbody>
          </table></div>
          </div>
        </div>
        </div>`;
      box.appendChild(el);
      el.querySelector(".team-toggle").addEventListener("click", () => { openCards.has(name) ? openCards.delete(name) : openCards.add(name); renderTeams(); });
      const canvas = openCards.has(name) ? el.querySelector(".team-chart canvas") : null;
      if (canvas && typeof Chart !== "undefined") {
        const byReq = t.usage.hasActivity !== false;
        const data = rows.filter((r) => r.inRoster || (byReq ? r.requests : r.spend)).slice(0, 20);
        const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim();
        const line = getComputedStyle(document.documentElement).getPropertyValue("--line").trim();
        canvas.parentElement.style.height = Math.max(120, data.length * 22 + 40) + "px";
        teamCharts.push(new Chart(canvas, {
          type: "bar",
          data: {
            labels: data.map((r) => r.email.split("@")[0]),
            datasets: [{
              label: byReq ? (t.usage.metric || "Requests") : "Extra spend (USD)",
              data: data.map((r) => (byReq ? r.requests || 0 : +(r.spend || 0).toFixed(2))),
              backgroundColor: data.map((r) => ((byReq ? r.requests : r.spend) ? PALETTE[0] : "#c9c6bd")),
              borderRadius: 3, minBarLength: 2,
            }],
          },
          options: {
            indexAxis: "y", responsive: true, maintainAspectRatio: false, animation: false,
            scales: {
              x: { type: byReq ? "logarithmic" : "linear", min: byReq ? 0.8 : 0, ticks: { color: muted, maxRotation: 0, callback: (v) => byReq ? ([1, 10, 100, 1000, 10000, 100000].includes(v) ? (v >= 1000 ? v / 1000 + "k" : v) : "") : "$" + v }, grid: { color: line }, title: { display: true, text: byReq ? `${t.usage.metric || "Requests"} (log scale)` : "Extra spend, USD", color: muted } },
              y: { ticks: { color: muted, autoSkip: false }, grid: { display: false } },
            },
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => byReq ? `${c.parsed.x.toLocaleString()} ${(t.usage.metric || "requests").toLowerCase()}` : usd(c.parsed.x) } } },
          },
        }));
      }
      const file = el.querySelector("input[type=file]");
      el.querySelector(".upload").addEventListener("click", () => file.click());
      file.addEventListener("change", () => file.files[0] && uploadCsv(name, file.files[0]));
      el.querySelector(".fixed-edit").addEventListener("click", () => {
        const amt = prompt(`${name}: fixed monthly cost (number only, blank to remove)`, fx ? fx.amount : "");
        if (amt === null) return;
        if (amt.trim() === "") return saveManual({ action: "saveTeam", name, fixed: null });
        const cur = (prompt("Currency (CAD or USD)", fx?.currency || "CAD") || "CAD").trim().toUpperCase();
        const day = parseInt(prompt("Day of the month it's billed (1-31)", fx?.day || "") || "", 10);
        const note = prompt("Note (seats, card…)", fx?.note || "") ?? "";
        saveManual({ action: "saveTeam", name, fixed: { amount: amt, currency: cur === "USD" ? "USD" : "CAD", day: day >= 1 && day <= 31 ? day : null, note } });
      });
      const pbox = el.querySelector(".paste-box");
      el.querySelector(".paste").addEventListener("click", () => { pbox.classList.toggle("hidden"); pbox.querySelector("textarea").focus(); });
      el.querySelector(".paste-cancel").addEventListener("click", () => pbox.classList.add("hidden"));
      el.querySelector(".paste-save").addEventListener("click", () => {
        const text = pbox.querySelector(".paste-text").value;
        const label = pbox.querySelector(".paste-label").value.trim() || "Count";
        // Find each email, then the first number after it (same line or the next lines).
        const re = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;
        const found = [...text.matchAll(re)];
        const rows = new Map();
        found.forEach((m, i) => {
          const end = i + 1 < found.length ? found[i + 1].index : text.length;
          const after = text.slice(m.index + m[0].length, end);
          const n = (after.match(/-?[\d,]+(?:\.\d+)?/) || [])[0];
          const email = m[1].toLowerCase();
          const r = rows.get(email) || { email, spend: 0, tokens: 0, requests: 0, products: [] };
          r.requests += n ? parseFloat(n.replace(/,/g, "")) || 0 : 0;
          rows.set(email, r);
        });
        if (!rows.size) return alert("No email addresses found in the pasted text.");
        saveManual({ action: "saveTeam", name, month, usage: { period: `Pasted ${new Date().toLocaleDateString()} (${label}, last 30 days)`, hasActivity: true, metric: label, rows: [...rows.values()] } });
      });
      el.querySelector(".clear")?.addEventListener("click", () => { if (confirm(`Clear ${name}'s usage for ${monthName}?`)) saveManual({ action: "saveTeam", name, month, usage: null }); });
      el.querySelector(".save").addEventListener("click", () => {
        const roster = el.querySelector(".roster").value.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.includes("@"));
        saveManual({ action: "saveTeam", name, roster });
      });
      el.querySelector(".del").addEventListener("click", () => { if (confirm(`Remove ${name}?`)) saveManual({ action: "deleteTeam", name }); });
    }
  }

  $("#newTeamForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim();
    if (name) { saveManual({ action: "saveTeam", name, roster: [] }); e.target.reset(); }
  });

  // Reads the Team plan spend export. Column names vary, so this looks for an
  // email column and spend / token columns by name, and adds rows up per email.
  function uploadCsv(team, file) {
    if (typeof Papa === "undefined") return alert("CSV reader didn't load. Check your connection and reload.");
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: (res) => {
        const cols = res.meta.fields || [];
        const find = (re, not) => cols.find((c) => re.test(c) && !(not && not.test(c)));
        const emailCol = find(/e-?mail/i) || find(/user|member/i);
        // Prefer net spend (what's actually billed beyond the seat), then any spend/cost column.
        const spendCol = find(/net_spend/i) || find(/spend|cost|usd|amount|price/i, /list|gross/i) || find(/spend|cost|usd|amount|price/i);
        // prompt + completion already include cache tokens, so don't add the cache columns again.
        const tokenCols = find(/prompt_tokens/i) && find(/completion_tokens/i)
          ? [find(/prompt_tokens/i), find(/completion_tokens/i)]
          : cols.filter((c) => /token/i.test(c) && !/cache|uncached/i.test(c));
        const reqCol = find(/requests/i);
        const memberCol = find(/is_current_member/i);
        const num = (v) => parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, "")) || 0;
        if (cols.includes("usage_date_utc") && cols.includes("cost_usd")) {
          return alert("This is a Console cost export (API spend per key), not a Team plan usage file.\n\nUpload it under \"Console uploads\" above, with the Console account's name (e.g. Overmind Console).");
        }
        if (!emailCol) return alert("Couldn't find an email column, so this doesn't look like a Team plan usage export. Columns found: " + cols.join(", "));
        const agg = new Map();
        for (const row of res.data) {
          const email = String(row[emailCol] || "").trim().toLowerCase();
          if (!email) continue;
          const a = agg.get(email) || { email, spend: 0, tokens: 0, requests: 0, products: [] };
          if (spendCol) a.spend += num(row[spendCol]);
          for (const c of tokenCols) a.tokens += num(row[c]);
          if (reqCol) a.requests += num(row[reqCol]);
          if (row.product && !a.products.includes(row.product)) a.products.push(row.product);
          if (memberCol && String(row[memberCol]).toLowerCase() === "false") a.former = true;
          agg.set(email, a);
        }
        const period = (file.name.match(/(\d{4}-\d{2}-\d{2})-to-(\d{4}-\d{2}-\d{2})/) || []).slice(1).join(" to ") || file.name;
        const fm = file.name.match(/(\d{4})-(\d{2})-\d{2}-to-(\d{4})-(\d{2})-\d{2}/);
        const month = fm ? `${fm[3]}-${fm[4]}` : $("#month").value; // file the upload under the month it ends in
        if (fm && `${fm[1]}-${fm[2]}` !== month) alert(`Heads up: this file covers ${period}, more than one month. It's saved under ${month}, but its numbers include earlier days. For accurate monthly numbers, export "MTD" (month to date) instead.`);
        const hasActivity = !!reqCol || tokenCols.length > 0;
        saveManual({ action: "saveTeam", name: team, month, usage: { period, hasActivity, rows: [...agg.values()] } }).then((ok) => {
          if (ok && $("#month").value !== month && [...$("#month").options].some((o) => o.value === month)) { $("#month").value = month; render(); }
        });
      },
      error: (err) => alert("Couldn't read CSV: " + err.message),
    });
  }

  // ---------- console uploads ----------
  function renderConsoleUploads() {
    const month = $("#month").value;
    const monthName = $("#month").selectedOptions[0]?.textContent || month;
    const list = Object.entries(DATA.manual.console || {});
    const rowsHtml = list.map(([name, c]) => {
      const rows = c.rows.filter((r) => r.day.startsWith(month));
      const days = [...new Set(rows.map((r) => r.day))].sort();
      const ups = (c.uploads || []).filter((u) => u.from <= `${month}-31` && u.to >= `${month}-01`);
      const last = ups.slice(-1)[0];
      if (!rows.length && !ups.length) return `<tr><td>${esc(name)}</td><td class="muted">nothing for ${esc(monthName)}</td><td></td><td></td><td></td></tr>`;
      return `<tr><td>${esc(name)}</td>
        <td>${days.length ? esc(days[0].slice(5) + " to " + days[days.length - 1].slice(5)) + ` <span class="muted small">(${days.length} day${days.length === 1 ? "" : "s"})</span>` : '<span class="muted">no usage</span>'}</td>
        <td class="num">${usd(rows.reduce((s, r) => s + r.usd, 0))}</td>
        <td>${last ? esc(new Date(last.at).toLocaleString()) : ""}</td>
        <td><button class="link" data-delc="${esc(name)}">Remove ${esc(monthName)}</button></td></tr>`;
    }).join("");
    $("#consoleUploads").innerHTML = `<thead><tr><th>Account</th><th>Days in ${esc(monthName)}</th><th class="num">Spend</th><th>Last upload</th><th></th></tr></thead><tbody>` +
      (list.length ? rowsHtml : `<tr><td colspan="5" class="muted">No Console files uploaded yet.</td></tr>`) + `</tbody>`;
    $("#consoleUploads").querySelectorAll("[data-delc]").forEach((btn) => btn.addEventListener("click", () => {
      if (confirm(`Remove ${btn.dataset.delc}'s data for ${monthName}? Other months stay.`)) saveManual({ action: "deleteConsole", account: btn.dataset.delc, month });
    }));
  }

  $("#consoleForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    const account = f.account.value.trim();
    const file = f.file.files[0];
    if (!account || !file) return;
    if (typeof Papa === "undefined") return alert("CSV reader didn't load. Check your connection and reload.");
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: (res) => {
        const cols = res.meta.fields || [];
        if (!cols.includes("usage_date_utc") || !cols.includes("cost_usd")) return alert("This doesn't look like a Console Cost export. Columns found: " + cols.join(", "));
        const agg = new Map();
        for (const r of res.data) {
          const day = String(r.usage_date_utc || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
          const ws = r.workspace && r.workspace !== "--" ? r.workspace : "Default";
          const key = r.api_key && r.api_key !== "--" ? r.api_key : "";
          const k = `${day}|${ws}|${r.api_key_id || key}|${r.model || "--"}`;
          const a = agg.get(k) || { day, ws, key, keyId: r.api_key_id || "", status: r.api_key_status || "", model: r.model || "--", usd: 0, cw: 0 };
          const v = parseFloat(r.cost_usd) || 0;
          a.usd += v;
          if (/cache_write/i.test(r.token_type || "")) a.cw += v;
          agg.set(k, a);
        }
        // Date range: from the file name (..._2026_12_01_to_2026_12_14...), else from the rows.
        const m = file.name.match(/(\d{4})_(\d{2})_(\d{2})_to_(\d{4})_(\d{2})_(\d{2})/);
        const days = [...agg.values()].map((r) => r.day).sort();
        const from = m ? `${m[1]}-${m[2]}-${m[3]}` : days[0];
        const to = m ? `${m[4]}-${m[5]}-${m[6]}` : days[days.length - 1];
        if (!from) return alert("No dated rows found and no date range in the file name, so there's nothing to record.");
        const rows = [...agg.values()].map((r) => ({ ...r, usd: Math.round(r.usd * 1e6) / 1e6, cw: Math.round(r.cw * 1e6) / 1e6 }));
        saveManual({ action: "saveConsole", account, from, to, file: file.name, rows }).then((ok) => { if (ok) f.reset(); });
      },
      error: (err) => alert("Couldn't read CSV: " + err.message),
    });
  });

  // ---------- other charges ----------
  function renderCharges(month) {
    const list = (DATA.manual.charges || []).filter((c) => c.date.startsWith(month)).sort((a, b) => a.date.localeCompare(b.date));
    const counts = new Map();
    const refs = new Map();
    for (const c of list) { const k = `${c.date}|${c.vendor.toLowerCase()}|${c.amount}|${c.currency}`; counts.set(k, (counts.get(k) || 0) + 1); if (c.ref) refs.set(k, [...(refs.get(k) || []), c.ref]); }
    // Same day + amount but every line has its own invoice number = separate real charges, not a duplicate.
    for (const [k, r] of refs) if (r.length === counts.get(k) && new Set(r).size === r.length) counts.set(k, 1);
    const totals = new Map();
    for (const c of list) { const k = `${c.vendor} (${c.currency})`; totals.set(k, (totals.get(k) || 0) + c.amount); }
    $("#chargeTable").innerHTML = `<thead><tr><th>Date</th><th>Vendor</th><th>Account</th><th class="num">Amount</th><th>Note</th><th></th></tr></thead><tbody>` +
      (list.length ? list.map((c) => {
        const dup = counts.get(`${c.date}|${c.vendor.toLowerCase()}|${c.amount}|${c.currency}`) > 1;
        const tm = chargeTeam(c);
        return `<tr><td>${esc(c.date)}</td><td>${esc(c.vendor)}</td><td>${esc(c.account)}<br><select class="team-pick small" data-charge="${esc(c.id)}" title="Which Team plan this charge belongs to">
          <option value=""${!c.team ? " selected" : ""}>${tm && !c.team ? "Team: " + esc(tm) + " (auto)" : "Team: auto (none found)"}</option>
          ${Object.keys(DATA.manual.teams || {}).map((n) => `<option value="${esc(n)}"${c.team === n ? " selected" : ""}>Team: ${esc(n)}</option>`).join("")}
          <option value="-"${c.team === "-" ? " selected" : ""}>Not a team plan</option>
        </select></td><td class="num">${money(c.amount, c.currency)}</td><td>${esc(c.note)} ${dup ? '<span class="tag warn">duplicate?</span>' : ""}</td><td><button class="link" data-del="${esc(c.id)}">Delete</button></td></tr>`;
      }).join("") : `<tr><td colspan="6" class="muted">No charges entered for this month.</td></tr>`) +
      [...totals].map(([k, v]) => `<tr class="total"><td colspan="3">${esc(k)} total</td><td class="num">${money(v, k.includes("USD") ? "USD" : "CAD")}</td><td colspan="2"></td></tr>`).join("") + `</tbody>`;
    $("#chargeTable").querySelectorAll(".team-pick").forEach((sel) => sel.addEventListener("change", () => saveManual({ action: "setChargeTeam", id: sel.dataset.charge, team: sel.value })));
    $("#chargeTable").querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => { if (confirm("Delete this charge?")) saveManual({ action: "deleteCharge", id: b.dataset.del }); }));
  }

  $("#chargeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    saveManual({ action: "addCharge", date: f.date.value, vendor: f.vendor.value, account: f.account.value, amount: f.amount.value, currency: f.currency.value, note: f.note.value })
      .then((ok) => { if (ok) { f.amount.value = ""; f.note.value = ""; } });
  });

  // ---------- tabs ----------
  function showTab(name) {
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    for (const t of ["overview", "data", "accounts"]) $("#tab-" + t).classList.toggle("hidden", name !== t);
    $("#month").classList.toggle("hidden", name === "accounts");
    if (name === "overview" && chart) chart.resize();
    try { sessionStorage.setItem("dashTab", name); } catch {}
  }
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

  // ---------- accounts ----------
  function renderAccounts() {
    const q = $("#acctFilter").value.trim().toLowerCase();
    const list = (DATA.manual.accounts || []).filter((a) => !q || Object.values(a).join(" ").toLowerCase().includes(q))
      .sort((a, b) => (a.service || "").localeCompare(b.service || "") || (a.name || "").localeCompare(b.name || ""));
    const link = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? `<a href="${esc(x.href)}" target="_blank" rel="noopener noreferrer">${esc(x.host)}</a>` : esc(u); } catch { return esc(u); } };
    $("#acctTable").innerHTML = `<thead><tr><th>Service</th><th>Account</th><th>Login email</th><th>Link</th><th>Role / plan</th><th>Owner</th><th>Who has access</th><th>Password stored in</th><th>Notes</th><th></th></tr></thead><tbody>` +
      (list.length ? list.map((a) => `<tr>
        <td>${esc(a.service)}</td><td><b>${esc(a.name)}</b></td>
        <td>${a.login ? `${esc(a.login)} <button class="link small" data-copy="${esc(a.login)}">copy</button>` : '<span class="muted">—</span>'}</td>
        <td>${a.url ? link(a.url) : ""}</td><td>${esc(a.role)}</td><td>${esc(a.owner)}</td><td class="wrap">${esc(a.access)}</td>
        <td>${a.passwordIn ? esc(a.passwordIn) : '<span class="tag warn">not set</span>'}</td>
        <td class="wrap small muted">${esc(a.notes)}</td>
        <td><button class="link" data-edit="${esc(a.id)}">Edit</button> <button class="link" data-dela="${esc(a.id)}">Delete</button></td>
      </tr>`).join("") : `<tr><td colspan="10" class="muted">No accounts${q ? " match" : ""}.</td></tr>`) + `</tbody>`;
    $("#acctTable").querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "copied"; setTimeout(() => (b.textContent = "copy"), 1200); } catch {}
    }));
    $("#acctTable").querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => openAccount(DATA.manual.accounts.find((x) => x.id === b.dataset.edit))));
    $("#acctTable").querySelectorAll("[data-dela]").forEach((b) => b.addEventListener("click", () => {
      const a = DATA.manual.accounts.find((x) => x.id === b.dataset.dela);
      if (a && confirm(`Delete ${a.name}?`)) saveManual({ action: "deleteAccount", id: a.id });
    }));
  }
  function openAccount(a) {
    const f = $("#acctForm");
    f.reset();
    for (const k of ["id", "service", "name", "login", "url", "role", "owner", "access", "passwordIn", "notes"]) f[k].value = a?.[k] || "";
    $("#acctTitle").textContent = a ? `Edit ${a.name}` : "Add account";
    $("#acctDialog").showModal();
  }
  $("#acctFilter").addEventListener("input", renderAccounts);
  $("#acctAdd").addEventListener("click", () => openAccount(null));
  $("#acctCancel").addEventListener("click", () => $("#acctDialog").close());
  $("#acctForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    // Guard: this field is for a location, not a password.
    if (/^(?=.*\d)(?=.*[a-z])(?=.*[^a-z\d\s]).{8,}$/i.test(f.passwordIn.value) && !/\s/.test(f.passwordIn.value) &&
        !confirm("That looks like an actual password. This field is meant for where the password is kept (e.g. \"Nightvault → Robuso\"). Save it anyway?")) return;
    const account = Object.fromEntries(["id", "service", "name", "login", "url", "role", "owner", "access", "passwordIn", "notes"].map((k) => [k, f[k].value]));
    if (await saveManual({ action: "saveAccount", account })) $("#acctDialog").close();
  });

  // ---------- invoice PDFs ----------
  const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
    jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  async function pdfText(file) {
    const lib = window.pdfjsLib;
    lib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    let text = "";
    for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
      const page = await doc.getPage(i);
      const c = await page.getTextContent();
      text += c.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("") + "\n";
    }
    return text.replace(/[ \t]+/g, " ");
  }

  function parseInvoice(text, fileName) {
    const t = text;
    // date: "Invoice Date: November 26, 2026", "Date paid Nov 26, 2026", or 2026-11-26
    let date = null;
    let m = t.match(/(?:invoice date|date paid|date of issue|date)\s*:?\s*([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/i) || t.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})\b/);
    if (m && MONTHS[m[1].toLowerCase()]) date = iso(m[3], MONTHS[m[1].toLowerCase()], m[2]);
    if (!date && (m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) date = iso(m[1], m[2], m[3]);
    // amount: Total / Amount paid / Amount due
    // Final amount, tax included: prefer "Amount paid", then "Amount due", then the LAST "Total" (never "Subtotal").
    const amt = (re) => { const all = [...t.matchAll(re)]; return all.length ? all[all.length - 1] : null; };
    const moneyRe = "\\s*:?\\s*(CA\\$|US\\$|C\\$|\\$|USD|CAD)?\\s*([0-9][0-9,]*\\.\\d{2})";
    m = amt(new RegExp("amount paid" + moneyRe, "gi")) || amt(new RegExp("amount due" + moneyRe, "gi")) || amt(new RegExp("(?<![a-z])total" + moneyRe, "gi"));
    const amount = m ? parseFloat(m[2].replace(/,/g, "")) : null;
    let currency = /CA\$|C\$|CAD/i.test(m?.[1] || "") || /\bCAD\b/.test(t) ? "CAD" : "USD";
    // reference: invoice or receipt number
    // Invoice number: "INV-…", or "Invoice number 9AQKWN0Z-0019" (PDF text can split it as "9AQKWN0Z -0019").
    const refM = t.match(/\b(INV-[A-Z0-9-]+)\b/i)
      || t.match(/(?:invoice|receipt)\s*(?:number|no\.?|#)\s*:?\s*([A-Z0-9]{4,}(?:\s?-\s?\d{2,})?)/i)
      || t.match(/^\s*([A-Z0-9]{6,}\s?-\s?\d{3,})\b/m);
    const ref = refM ? refM[1].replace(/\s+/g, "") : "";
    const vendor = /vectorize|hindsight/i.test(t) ? "Vectorize (Hindsight)" : /anthropic/i.test(t) ? "Anthropic" : (t.trim().split("\n")[0] || "Other").slice(0, 60);
    const billTo = (t.match(/bill to\s+([^\n]+?)(?:\s+invoice details|\n)/i) || [])[1] || "";
    const desc = (t.match(/description[\s\S]*?\n([^\n]+?)\s+\d+\s+\$/i) || [])[1] || "";
    return { date, amount, currency, ref, vendor, account: billTo.trim(), note: [ref, desc.trim()].filter(Boolean).join(" · "), file: fileName };
  }

  $("#invoiceBtn").addEventListener("click", () => $("#invoiceFiles").click());
  $("#invoiceFiles").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (!files.length) return;
    if (!window.pdfjsLib) return alert("PDF reader didn't load. Check your connection and reload.");
    const btn = $("#invoiceBtn");
    btn.disabled = true; btn.textContent = `Reading ${files.length} PDF(s)…`;
    const ok = [], bad = [];
    for (const f of files) {
      try {
        const inv = parseInvoice(await pdfText(f), f.name);
        if (inv.date && inv.amount != null) ok.push(inv); else bad.push(f.name);
      } catch { bad.push(f.name); }
    }
    const acct = $("#invoiceAccount").value.trim();
    if (acct) ok.forEach((i) => (i.account = acct));
    btn.disabled = false; btn.textContent = "Upload invoice PDFs";
    if (!ok.length) return alert("Couldn't read a date and total from: " + bad.join(", "));
    const saved = await saveManual({ action: "addCharges", charges: ok });
    if (saved) {
      const r = DATA.manual.lastBulk || {};
      const month = ok.map((i) => i.date.slice(0, 7)).sort().pop();
      if ([...$("#month").options].some((o) => o.value === month)) { $("#month").value = month; render(); }
      alert(`Added ${r.added ?? ok.length} invoice(s)` + (r.skipped ? `, skipped ${r.skipped} already on file` : "") + (bad.length ? `.\nCouldn't read: ${bad.join(", ")}` : "."));
    }
  });

  async function saveManual(payload) {
    try {
      DATA.manual = await api("/api/manual", { method: "POST", body: JSON.stringify(payload) });
      buildMonthPicker(); render();
      return true;
    } catch (e) {
      if (e.auth) showLogin("Session expired. Enter the password again.");
      else alert("Save failed: " + e.message);
      return false;
    }
  }

  // ---------- start ----------
  if (password) load(); else showLogin();
})();
