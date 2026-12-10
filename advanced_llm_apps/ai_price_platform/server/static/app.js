/* AiPrice — SPA sans dépendance : état, routeur, composants, graphiques SVG. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const S = {
  route: 'dashboard', env: 'prod', period: '30d', metric: 'revenue_net',
  stores: [], brands: [], channels: [], platforms: [],
  start: null, end: null, meta: null, filtersOpen: false, opsTab: 'products',
  analysisDim: 'store', biDim: 'store', biMetric: 'revenue', wfId: null,
  me: null, perms: [],
};
const can = module => S.perms.includes('*') || S.perms.includes(module);

/* ---------------------------------------------------------------- utils */
const eur = (v, cur = '€') => {
  if (v === null || v === undefined || isNaN(v)) return '—';
  const n = Math.abs(v) >= 1000 ? Math.round(v) : Math.round(v * 100) / 100;
  return n.toLocaleString('fr-FR', {maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2}) + ' ' + cur;
};
const pct = v => (v === null || v === undefined || isNaN(v)) ? '—' : (Math.round(v * 10) / 10).toLocaleString('fr-FR') + ' %';
const num = v => (v ?? 0).toLocaleString('fr-FR');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const dshort = d => new Date(d).toLocaleDateString('fr-FR', {day: '2-digit', month: '2-digit'});
const dt = d => d ? new Date(d).toLocaleString('fr-FR', {day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'}) : '—';
const toast = (msg, kind = '') => {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 300); }, 3600);
};
const TAGS = {ok: 'ok', active: 'ok', success: 'ok', fulfilled: 'info', running: 'info', approved: 'ok',
  degraded: 'warn', warning: 'warn', paused: 'warn', awaiting_approval: 'warn', processing: 'warn',
  draft: 'info', pending: 'warn', changes_requested: 'warn', simulated: 'violet', waiting_approval: 'violet',
  error: 'err', failing: 'err', failed: 'err', rejected: 'err', cancelled: 'err', critical: 'err',
  disconnected: 'err', refunded: 'warn', low: 'info', medium: 'warn', high: 'err', normal: 'info',
  info: 'info', open: 'info', ai_drafted: 'violet', escalated: 'err', closed: 'ok'};
const tag = (v, label) => `<span class="tag ${TAGS[v] || ''}">${esc(label || v)}</span>`;

/* ---------------------------------------------------------------- api */
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: {'Content-Type': 'application/json', 'X-AiPrice-Env': S.env, ...(opts.headers || {})},
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('Erreur ' + res.status));
  return data;
}
const qs = extra => {
  const p = new URLSearchParams({period: S.period, ...extra});
  if (S.stores.length) p.set('stores', S.stores.join(','));
  if (S.brands.length) p.set('brands', S.brands.join(','));
  if (S.channels.length) p.set('channels', S.channels.join(','));
  if (S.platforms.length) p.set('platforms', S.platforms.join(','));
  if (S.start && S.end) { p.set('start', S.start); p.set('end', S.end); }
  return p.toString();
};

/* ---------------------------------------------------------------- charts */
const TIP = $('#tip');
function showTip(e, html) {
  TIP.innerHTML = html; TIP.style.opacity = 1;
  TIP.style.left = Math.min(e.clientX + 14, innerWidth - 200) + 'px';
  TIP.style.top = (e.clientY - 12) + 'px';
}
const hideTip = () => TIP.style.opacity = 0;

function lineChart(series, opts = {}) {
  const W = opts.w || 720, H = opts.h || 220, P = {t: 14, r: 12, b: 22, l: 48};
  const all = series.flatMap(s => s.points.map(p => p.value));
  if (opts.forecast) all.push(...opts.forecast.flatMap(p => [p.high, p.low]));
  const max = Math.max(1, ...all), min = 0;
  const n = Math.max(...series.map(s => s.points.length));
  const x = i => P.l + (n <= 1 ? 0 : i * (W - P.l - P.r) / (n - 1));
  const y = v => H - P.b - (v - min) / (max - min) * (H - P.t - P.b);
  const gridY = [0, .25, .5, .75, 1].map(f => {
    const v = min + (max - min) * f;
    return `<line class="grid-line" x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}"/>
            <text x="${P.l - 8}" y="${y(v) + 3}" text-anchor="end">${opts.fmt ? opts.fmt(v) : num(Math.round(v))}</text>`;
  }).join('');
  let defs = '', area = '', lines = '', pts = '';
  series.forEach((s, si) => {
    if (!s.points.length) return;
    const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
    const c = s.color || ['#3ddc97', '#4cc9f0', '#a78bfa'][si % 3];
    defs += `<linearGradient id="g${si}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${c}" stop-opacity="${si ? .12 : .3}"/>
      <stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient>`;
    if (!si) area = `<path d="${d} L${x(s.points.length - 1)},${H - P.b} L${P.l},${H - P.b} Z" fill="url(#g0)"/>`;
    lines += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"
      ${s.dashed ? 'stroke-dasharray="5 4"' : ''}/>`;
    pts += s.points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.value)}" r="9" fill="transparent"
      data-tip="<b>${esc(p.label)}</b>${esc(s.name || '')} : ${opts.fmt ? opts.fmt(p.value) : num(p.value)}"
      onmousemove="showTip(event,this.dataset.tip)" onmouseleave="hideTip()"/>`).join('');
  });
  if (opts.forecast && opts.forecast.length) {
    const start = series[0].points.length;
    const lo = opts.forecast.map((p, i) => `${i ? 'L' : 'M'}${x(start + i).toFixed(1)},${y(p.low).toFixed(1)}`).join(' ');
    const hi = opts.forecast.map((p, i) => `${i ? 'L' : 'M'}${x(start + i).toFixed(1)},${y(p.high).toFixed(1)}`).join(' ');
    lines += `<path d="${lo}" fill="none" stroke="#a78bfa" stroke-width="1" stroke-dasharray="3 3"/>`;
    lines += `<path d="${hi}" fill="none" stroke="#a78bfa" stroke-width="1" stroke-dasharray="3 3"/>`;
    lines += `<path d="${opts.forecast.map((p, i) => `${i ? 'L' : 'M'}${x(start + i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')}"
      fill="none" stroke="#a78bfa" stroke-width="2" stroke-dasharray="6 4"/>`;
  }
  const labels = series[0].points.filter((_, i) => i % Math.ceil(n / 7) === 0)
    .map((p, k) => `<text x="${x(k * Math.ceil(n / 7))}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">
    <defs>${defs}</defs>${gridY}${area}${lines}${pts}${labels}
    <line class="axis" x1="${P.l}" x2="${W - P.r}" y1="${H - P.b}" y2="${H - P.b}"/></svg>`;
}

function bars(items, opts = {}) {
  const W = opts.w || 560, H = opts.h || 220, P = {t: 10, r: 8, b: 42, l: 8};
  const max = Math.max(1, ...items.map(i => Math.abs(i.value)));
  const bw = (W - P.l - P.r) / Math.max(1, items.length);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="height:${H}px">
    ${items.map((it, i) => {
      const h = Math.abs(it.value) / max * (H - P.t - P.b);
      const x = P.l + i * bw + bw * 0.16, y = H - P.b - h, w = bw * 0.68;
      const c = it.color || (it.value < 0 ? '#f87171' : '#3ddc97');
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${Math.max(1, h)}" rx="4" fill="${c}" opacity=".85"
        data-tip="<b>${esc(it.label)}</b>${opts.fmt ? opts.fmt(it.value) : num(it.value)}"
        onmousemove="showTip(event,this.dataset.tip)" onmouseleave="hideTip()"/>
        <text x="${x + w / 2}" y="${y - 4}" text-anchor="middle" style="fill:#93a3b8">${opts.fmt ? opts.fmt(it.value) : ''}</text>
        <text x="${x + w / 2}" y="${H - P.b + 14}" text-anchor="middle"
          style="font-size:9.5px">${esc(it.label.length > 15 ? it.label.slice(0, 14) + '…' : it.label)}</text></g>`;
    }).join('')}</svg>`;
}

function donut(items, opts = {}) {
  const size = opts.size || 190, r = size / 2 - 12, cx = size / 2, cy = size / 2;
  const total = items.reduce((a, b) => a + b.value, 0) || 1;
  let a0 = -Math.PI / 2;
  const colors = ['#3ddc97', '#4cc9f0', '#a78bfa', '#fbbf24', '#f87171', '#34d399', '#60a5fa'];
  const arcs = items.map((it, i) => {
    const a1 = a0 + it.value / total * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
    const d = `M${cx},${cy} L${x0},${y0} A${r},${r} 0 ${large},1 ${x1},${y1} Z`;
    a0 = a1;
    return `<path d="${d}" fill="${colors[i % colors.length]}" opacity=".82"
      data-tip="<b>${esc(it.label)}</b>${opts.fmt ? opts.fmt(it.value) : num(it.value)} — ${(it.value / total * 100).toFixed(1)} %"
      onmousemove="showTip(event,this.dataset.tip)" onmouseleave="hideTip()"/>`;
  }).join('');
  return `<div class="row" style="align-items:center">
    <svg class="chart" viewBox="0 0 ${size} ${size}" style="width:${size}px;height:${size}px">${arcs}
      <circle cx="${cx}" cy="${cy}" r="${r * 0.55}" fill="#0d131d"/></svg>
    <div style="flex:1;min-width:150px">${items.map((it, i) =>
      `<div class="row" style="justify-content:space-between;font-size:11.5px;padding:3px 0">
        <span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${colors[i % colors.length]};margin-right:6px"></i>${esc(it.label)}</span>
        <span class="mono dim">${(it.value / total * 100).toFixed(1)} %</span></div>`).join('')}</div></div>`;
}

function spark(vals, color = '#3ddc97') {
  if (!vals || vals.length < 2) return '';
  const W = 72, H = 22, max = Math.max(...vals), min = Math.min(...vals);
  const y = v => H - 2 - (v - min) / (max - min || 1) * (H - 4);
  return `<svg class="spark" width="${W}" height="${H}"><path d="${vals.map((v, i) =>
    `${i ? 'L' : 'M'}${i * W / (vals.length - 1)},${y(v).toFixed(1)}`).join(' ')}"
    fill="none" stroke="${color}" stroke-width="1.5"/></svg>`;
}

function waterfall(lines) {
  let cum = 0; const W = 620, H = 250, bw = (W - 40) / lines.length;
  const absMax = Math.max(...lines.map(l => Math.abs(l.amount)), 1);
  const parts = lines.map((l, i) => {
    const isTotal = l.kind === 'total' || l.kind === 'subtotal';
    const start = l.kind === 'minus' ? cum : cum;
    const end = l.kind === 'minus' ? cum + l.amount : (isTotal ? l.amount : cum + l.amount);
    const top = Math.max(start, end), bot = Math.min(start, end);
    const yTop = 20 + (absMax * 1.1 - top) / (absMax * 2.2) * (H - 50);
    const h = Math.abs(end - start) / (absMax * 2.2) * (H - 50);
    if (!l.kind.includes('minus') && l.kind !== 'revenue') cum = end;
    if (l.kind === 'minus') cum = end;
    const color = l.kind === 'minus' ? '#f87171' : l.kind === 'total' ? '#4cc9f0' : l.kind === 'subtotal' ? '#3ddc97' : '#93a3b8';
    const x = 10 + i * bw;
    return `<g><rect x="${x + 4}" y="${yTop}" width="${bw - 8}" height="${Math.max(2, h)}" rx="3" fill="${color}" opacity=".85"
      data-tip="<b>${esc(l.label)}</b>${eur(l.amount)}" onmousemove="showTip(event,this.dataset.tip)" onmouseleave="hideTip()"/>
      <text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" style="font-size:8.5px">${esc(l.label.slice(0, 12))}</text></g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="height:${H}px">${parts}</svg>`;
}

/* ---------------------------------------------------------------- shell */
const ROUTES = {
  dashboard: ['Tableau de bord', 'KPI consolidés, comparés à la période précédente', renderDashboard],
  analytics: ['Analytique revenus', 'Multi-dimensions, Pareto, prévisions', renderAnalytics],
  finance: ['Centre financier', 'P&L, cash-flow, budget vs réel', renderFinance],
  ads: ['Publicité', 'Performance multi-plateformes et recommandations', renderAds],
  bi: ['Business Intelligence', 'Insights automatiques et rapports ad-hoc', renderBI],
  stores: ['Magasins & marques', "Master data et performance par point de vente", renderStores],
  operations: ['Opérations', 'Produits, stocks, commandes, clients, tickets, Kanban', renderOps],
  integrations: ['Intégrations', 'Santé des connecteurs et supervision', renderIntegrations],
  reports: ['Reporting', 'Rapports programmés et exportables', renderReports],
  agents: ['Agents IA', 'Registre, exécutions, coûts', renderAgents],
  missions: ['Mission Control', 'Objectifs en langage naturel et suivi', renderMissions],
  workflows: ['Automatisation', 'Workflow builder et journal d\'exécution', renderWorkflows],
  approvals: ['Approbations', 'Actions sensibles en attente de validation', renderApprovals],
  team: ['Équipe & RBAC', 'Utilisateurs, rôles et permissions', renderTeam],
  audit: ["Journal d'audit", 'Traçabilité de toutes les actions', renderAudit],
};

function buildFilters() {
  const box = $('#global-filters');
  if (!S.filtersOpen) { box.innerHTML = ''; return; }
  const opts = (list, sel, label) => `<label class="field">${label}
    <select multiple size="1" id="f-${label}" onchange="setFilter('${label}',this)">${list.map(o =>
      `<option value="${esc(o.v)}" ${sel.includes(o.v) ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select></label>`;
  box.innerHTML = `
    <label class="field">Période<select onchange="S.period=this.value;S.start=S.end=null;render()">
      ${S.meta.periods.map(p => `<option value="${p.key}" ${S.period === p.key ? 'selected' : ''}>${p.label}</option>`).join('')}
      </select></label>
    <label class="field">Du<input type="date" value="${S.start || ''}" onchange="S.start=this.value;render()"></label>
    <label class="field">Au<input type="date" value="${S.end || ''}" onchange="S.end=this.value;render()"></label>
    ${opts(S.meta.stores.map(s => ({v: s.id, t: s.name})), S.stores, 'stores')}
    ${opts(S.meta.brands.map(s => ({v: s.id, t: s.name})), S.brands, 'brands')}
    ${opts(S.meta.channels.map(c => ({v: c, t: c})), S.channels, 'channels')}
    ${opts(S.meta.platforms.map(c => ({v: c, t: c})), S.platforms, 'platforms')}
    <button class="btn sm ghost" onclick="resetFilters()">Réinitialiser</button>`;
}
window.setFilter = (key, el) => {
  S[key === 'stores' ? 'stores' : key] = [...el.selectedOptions].map(o => o.value);
  render();
};
window.resetFilters = () => { S.stores = []; S.brands = []; S.channels = []; S.platforms = []; S.start = S.end = null; render(); };

function activeFilterCount() { return S.stores.length + S.brands.length + S.channels.length + S.platforms.length + (S.start ? 1 : 0); }

async function refreshShell() {
  S.meta = await api('/meta');
  const me = await api('/me');
  S.me = me.user; S.perms = me.permissions;
  S.env = S.meta.env;
  const pill = $('#env-pill');
  pill.className = 'env-pill ' + (S.env === 'sim' ? 'sim' : 'prod');
  $('#env-label').textContent = S.env === 'sim' ? 'Simulation' : 'Production';
  $('#kill-btn').textContent = S.meta.kill_switch ? 'Kill switch : ACTIF' : 'Kill switch';
  $('#kill-btn').disabled = !can('kill_switch');
  $('#kill-btn').title = can('kill_switch') ? 'Arrêt global des agents et workflows'
    : 'Réservé aux rôles admin / owner';
  $('#kill-btn').classList.toggle('primary', S.meta.kill_switch);
  const us = $('#user-select');
  us.innerHTML = S.meta.users.map(u => `<option value="${u.id}" ${u.id === S.meta.current_user?.id ? 'selected' : ''}>
    ${esc(u.name)} · ${u.role}</option>`).join('');
  const alerts = await api('/alerts');
  const pending = await api('/approvals');
  const b = $('#nav-approvals');
  b.hidden = !pending.pending; b.textContent = pending.pending;
  $('#page-sub').innerHTML = `${ROUTES[S.route][1]} · <span class="mono">${S.meta.periods.find(p => p.key === S.period)?.label || ''}</span>
    ${S.env === 'sim' ? ' · <span style="color:var(--amber)">Données simulées</span>' : ''}
    ${activeFilterCount() ? ` · <span style="color:var(--accent-2)">${activeFilterCount()} filtre(s)</span>` : ''}
    ${alerts.unread ? ` · <span style="color:var(--red)">${alerts.unread} alerte(s)</span>` : ''}`;
  buildFilters();
}

function render() { location.hash = S.route; }

const ROUTE_MODULE = {dashboard: 'dashboard', analytics: 'analytics', finance: 'finance', ads: 'ads',
  bi: 'bi', stores: 'store_admin', operations: 'operations', integrations: 'integrations',
  reports: 'reports', agents: 'agents', missions: 'missions', workflows: 'workflows',
  approvals: 'approvals', team: 'team', audit: 'team'};

function applyRBAC() {
  $$('.nav-item').forEach(n => {
    const m = ROUTE_MODULE[n.dataset.route];
    n.style.display = (m === 'store_admin' ? (can('store_admin') || can('analytics')) : can(m)) ? '' : 'none';
  });
  $$('#global-filters select').forEach(sel => { sel.disabled = !can('analytics'); });
}

async function draw() {
  const [title] = ROUTES[S.route];
  $('#page-title').textContent = title;
  applyRBAC();
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.route === S.route));
  const c = $('#content');
  c.innerHTML = `<div class="empty">Chargement…</div>`;
  try {
    await refreshShell();
    const need = ROUTE_MODULE[S.route];
    if (!can(need)) {
      c.innerHTML = `<div class="empty"><b style="color:var(--red)">Accès refusé</b><br><br>
        Le rôle « ${esc(S.me.role)} » n'a pas la permission « ${esc(need)} ».<br>
        Le contrôle est appliqué côté serveur (HTTP 403) et journalisé dans l'audit.<br><br>
        <button class="btn" onclick="document.getElementById('user-select').focus()">Changer d'utilisateur</button></div>`;
      return;
    }
    c.innerHTML = await ROUTES[S.route][2]();
    c.scrollTop = 0;
  } catch (e) {
    c.innerHTML = `<div class="empty">Erreur : ${esc(e.message)}<br><br><button class="btn" onclick="draw()">Réessayer</button></div>`;
  }
}

/* ---------------------------------------------------------------- cards */
function kpiCard(k, extra = '') {
  const fmt = k.unit === 'currency' ? eur(k.value) : k.unit === 'percent' ? pct(k.value)
    : k.unit === 'ratio' ? (Math.round(k.value * 100) / 100) : num(k.value);
  const prevFmt = k.unit === 'currency' ? eur(k.prev) : k.unit === 'percent' ? pct(k.prev)
    : k.unit === 'ratio' ? (Math.round(k.prev * 100) / 100) : num(k.prev);
  const arrow = k.trend === 'up' ? '▲' : k.trend === 'down' ? '▼' : '■';
  return `<div class="card kpi">
    <div class="lbl">${esc(k.label)}</div>
    <div class="val">${fmt}</div>
    <div class="delta ${k.trend}"><b>${arrow} ${k.delta_pct === null ? '—' : Math.abs(k.delta_pct) + ' %'}</b>
      <span>vs ${prevFmt}</span></div>
    ${extra}
  </div>`;
}

function table(headers, rows, opts = {}) {
  if (!rows.length) return `<div class="empty">Aucune donnée sur ce périmètre.</div>`;
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h =>
    `<th class="${h.right ? 'right' : ''}">${esc(h.label ?? h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((cell, i) => {
      const h = headers[i];
      return `<td class="${h && h.right ? 'right' : ''}">${cell ?? '—'}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function shareBar(rows, key = 'revenue') {
  const max = Math.max(...rows.map(r => r[key] || 0), 1);
  return rows.map(r => `<div class="row" style="gap:10px;padding:5px 0">
    <span style="flex:0 0 42%;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span>
    <span class="bar-cell" style="flex:1;height:16px;background:#0b1119;border-radius:4px">
      <span class="fill" style="width:${(r[key] || 0) / max * 100}%"></span></span>
    <span class="mono dim right" style="flex:0 0 78px">${eur(r[key])}</span></div>`).join('');
}

/* ---------------------------------------------------------------- views */
async function renderDashboard() {
  const d = await api('/dashboard?' + qs({metric: S.metric}));
  const k = d.kpis;
  const series = [{name: 'Période', points: d.series.current.map(p => ({label: dshort(p.day), value: p.value})), color: '#3ddc97'},
    {name: 'Période précédente', points: d.series.previous.map(p => ({label: dshort(p.day), value: p.value})), color: '#4cc9f0', dashed: true}];
  const alerts = d.alerts;
  return `
  <div class="grid g4" style="margin-bottom:14px">
    ${kpiCard(k.revenue_net)}${kpiCard(k.gross_profit)}${kpiCard(k.aov)}${kpiCard(k.orders)}
  </div>
  <div class="grid g4" style="margin-bottom:14px">
    ${kpiCard(k.ad_spend)}${kpiCard(k.roas)}${kpiCard(k.cac)}${kpiCard(k.margin_pct)}
  </div>
  <div class="grid" style="grid-template-columns:minmax(0,2fr) minmax(0,1fr);margin-bottom:14px">
    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:6px">
        <div><h3 style="margin:0">Évolution du ${d.metrics_available.find(m => m.key === S.metric)?.label || 'CA net'}</h3>
        <span class="dim" style="font-size:11px">${k._period.start} → ${k._period.end} · comparé à ${k._period.prev_start} → ${k._period.prev_end}</span></div>
        <div class="metric-tabs">${d.metrics_available.map(m =>
          `<button class="${m.key === S.metric ? 'active' : ''}" onclick="S.metric='${m.key}';draw()">${m.label}</button>`).join('')}</div>
      </div>
      ${lineChart(series, {h: 240, fmt: v => eur(v)})}
    </div>
    <div class="card">
      <h3>Alertes &amp; signaux</h3>
      ${alerts.length ? alerts.map(a => `<div class="insight ${a.severity === 'critical' ? 'critical' : a.severity === 'warning' ? 'warning' : 'info'}"
        style="margin-bottom:8px;cursor:pointer" onclick="location.hash='${a.link.replace('/', '')}'">
        <b>${esc(a.title)}</b><p>${esc(a.body)}</p></div>`).join('') : '<div class="empty">Aucune alerte.</div>'}
    </div>
  </div>
  <div class="grid g3">
    <div class="card"><h3>CA par magasin</h3>${donut(d.stores.map(s => ({label: s.label, value: s.revenue})), {size: 170})}</div>
    <div class="card"><h3>Top produits</h3>${table([{label: 'Produit'}, {label: 'CA', right: true}, {label: 'Marge', right: true}],
      d.products.slice(0, 6).map(p => [esc(p.label), eur(p.revenue), `<span class="${p.margin_pct > 50 ? '' : 'muted'}">${pct(p.margin_pct)}</span>`]))}</div>
    <div class="card"><h3>ROAS par plateforme</h3>${bars(d.platforms.map(p => ({label: p.label, value: p.roas})), {h: 190, fmt: v => v ? v.toFixed(2) : '0'})}</div>
  </div>`;
}

async function renderAnalytics() {
  const dim = S.analysisDim || 'store';
  const d = await api('/analytics/' + dim + '?' + qs());
  const tabs = [['store', 'Magasins'], ['brand', 'Marques'], ['channel', 'Canaux'], ['product', 'Produits']];
  return `
  <div class="row" style="justify-content:space-between;margin-bottom:12px">
    <div class="tabs" style="border:none;margin:0">${tabs.map(([k, l]) =>
      `<div class="tab ${dim === k ? 'active' : ''}" onclick="S.analysisDim='${k}';draw()">${l}</div>`).join('')}</div>
    <div class="row">
      <span class="tag info">CA net ${eur(d.totals.revenue_net)}</span>
      <span class="tag">Marge ${pct(d.totals.margin_pct)}</span>
      <span class="tag">${d.rows.length} lignes</span>
    </div>
  </div>
  <div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr);margin-bottom:14px">
    <div class="card"><h3>${tabs.find(t => t[0] === dim)[1]} — CA net</h3>
      ${bars(d.rows.slice(0, 10).map(r => ({label: r.label, value: r.revenue})), {h: 230, fmt: v => eur(v)})}
      <div class="hr"></div>${shareBar(d.rows.slice(0, 6))}</div>
    <div class="card"><h3>Tendance journalière du CA net</h3>
      ${lineChart([{name: 'CA net', points: d.series.map(p => ({label: dshort(p.day), value: p.value}))}], {h: 230, fmt: v => eur(v)})}
      <div class="hr"></div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        ${d.anomalies.length ? d.anomalies.map(a => `<span class="tag ${a.kind === 'pic' ? 'ok' : 'warn'}">
          ${a.kind} ${a.day} (z=${a.zscore})</span>`).join('') : '<span class="tag ok">Aucune anomalie détectée (±2σ)</span>'}
      </div></div>
  </div>
  <div class="grid" style="grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)">
    <div class="card"><h3>Détail ${dim === 'product' ? 'par produit' : ''}</h3>
      ${table([{label: 'Libellé'}, {label: 'CA net', right: true}, {label: 'Marge', right: true},
        {label: 'Marge %', right: true}, {label: 'Commandes', right: true}, {label: 'Part', right: true}],
        d.rows.map(r => [esc(r.label), eur(r.revenue), eur(r.profit), pct(r.margin_pct), num(r.orders),
          `<div class="row" style="justify-content:flex-end;gap:6px"><span class="mono dim">${pct(r.share_pct)}</span></div>`]))}
      ${d.pareto ? `<div class="hr"></div><div class="insight info"><b>Pareto</b>
        <p>${d.pareto.products_for_80pct} produits génèrent 80 % du chiffre d'affaires sur ${d.pareto.items.length} vendus.</p></div>` : ''}
    </div>
    <div class="card"><h3>Prévision 14 jours</h3>
      <div class="dim" style="font-size:11.5px;margin-bottom:8px">${d.forecast.method} · RMSE ${eur(d.forecast.rmse)}</div>
      ${lineChart([{name: 'Réalisé', points: d.forecast.history.slice(-21).map(p => ({label: dshort(p.day), value: p.value})), color: '#3ddc97'},
        {name: 'Prévision', points: d.forecast.forecast.map(p => ({label: dshort(p.day), value: p.value})), color: '#a78bfa', dashed: true}],
        {h: 200, fmt: v => eur(v)})}
      <div class="hr"></div>
      ${table([{label: 'Jour'}, {label: 'Bas', right: true}, {label: 'Prévu', right: true}, {label: 'Haut', right: true}],
        d.forecast.forecast.slice(0, 6).map(f => [f.day, eur(f.low), `<b>${eur(f.value)}</b>`, eur(f.high)]))}
    </div>
  </div>`;
}

async function renderFinance() {
  const d = await api('/finance/pl?' + qs());
  const pl = d.pl;
  const lineColor = k => k === 'total' ? 'var(--accent-2)' : k === 'subtotal' ? 'var(--accent)' : k === 'minus' ? 'var(--red)' : 'var(--txt-2)';
  return `
  <div class="grid g4" style="margin-bottom:14px">
    <div class="card kpi"><div class="lbl">CA net</div><div class="val">${eur(pl.totals.revenue_net)}</div>
      <div class="delta flat"><span>${pl.totals.orders} commandes</span></div></div>
    <div class="card kpi"><div class="lbl">Marge brute</div><div class="val">${eur(pl.totals.gross_profit)}</div>
      <div class="delta flat"><b>${pct(pl.margin_pct)}</b><span>du CA net</span></div></div>
    <div class="card kpi"><div class="lbl">EBITDA</div><div class="val">${eur(pl.ebitda)}</div>
      <div class="delta flat"><b>${pct(pl.ebitda_pct)}</b><span>marge EBITDA</span></div></div>
    <div class="card kpi"><div class="lbl">Point mort publicitaire</div><div class="val">${eur(pl.breakeven)}</div>
      <div class="delta flat"><span>seuil de rentabilité du spend</span></div></div>
  </div>
  <div class="grid" style="grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);margin-bottom:14px">
    <div class="card"><h3>Compte de résultat — ${pl.totals.orders ? '30 derniers jours' : ''}</h3>
      <table><tbody>${pl.lines.map(l => `<tr style="font-weight:${l.kind === 'total' || l.kind === 'subtotal' ? 600 : 400}">
        <td style="color:${lineColor(l.kind)}">${esc(l.label)}</td>
        <td class="right mono" style="color:${l.amount < 0 ? 'var(--red)' : 'var(--txt)'}">${eur(l.amount)}</td>
        <td class="right dim" style="width:80px">${pl.totals.revenue_net ? pct(l.amount / pl.totals.revenue_net * 100) : ''}</td>
      </tr>`).join('')}</tbody></table>
      <div class="hr"></div>
      <div class="flow-chip">Waterfall du CA brut à l'EBITDA</div>${waterfall(pl.lines)}
    </div>
    <div class="card"><h3>Cash-flow mensuel</h3>
      ${lineChart([{name: 'Solde cumulé', points: d.cashflow.map(c => ({label: c.month, value: c.balance})), color: '#4cc9f0'},
        {name: 'Encaissements', points: d.cashflow.map(c => ({label: c.month, value: c.in})), color: '#3ddc97'}],
        {h: 200, fmt: v => eur(v)})}
      <div class="hr"></div>
      ${table(['Mois', {label: 'Encaissé', right: true}, {label: 'Décaissé', right: true}, {label: 'Solde', right: true}],
        d.cashflow.slice(-5).map(c => [c.month, eur(c.in), eur(c.out), `<b>${eur(c.balance)}</b>`]))}
    </div>
  </div>
  <div class="grid g3">
    <div class="card"><h3>Budget publicitaire vs réel</h3>
      <div class="row" style="justify-content:space-between;font-size:12px"><span class="muted">Réel</span><b>${eur(d.budget_ads.actual)}</b></div>
      <div class="gauge" style="--p:${Math.min(100, d.budget_ads.actual / (d.budget_ads.planned || 1) * 100)};margin:8px 0">
        <i class="${d.budget_ads.actual > d.budget_ads.planned ? 'over' : ''}"></i></div>
      <div class="row" style="justify-content:space-between;font-size:12px"><span class="muted">Budget</span><b>${eur(d.budget_ads.planned)}</b></div>
      <div class="insight ${d.budget_ads.actual > d.budget_ads.planned ? 'warning' : 'info'}" style="margin-top:12px">
        <b>${d.budget_ads.actual > d.budget_ads.planned ? 'Dépassement' : 'Sous-consommation'} de
        ${pct(Math.abs(d.budget_ads.actual / d.budget_ads.planned - 1) * 100)}</b>
        <p>Le workflow « Dérive de budget pub » surveille ce ratio chaque matin.</p></div>
    </div>
    <div class="card"><h3>Marge par magasin</h3>${shareBar(d.stores, 'profit')}
      <div class="hr"></div>${shareBar(d.stores, 'revenue')}</div>
    <div class="card"><h3>Top 10 produits par marge</h3>${table(['Produit', {label: 'Marge', right: true}, {label: '%', right: true}],
      d.products.map(p => [esc(p.label), eur(p.profit), pct(p.margin_pct)]))}</div>
  </div>`;
}

async function renderAds() {
  const d = await api('/ads?' + qs());
  const tot = d.platforms.reduce((a, p) => ({spend: a.spend + p.spend, rev: a.rev + p.revenue}), {spend: 0, rev: 0});
  return `
  <div class="grid g4" style="margin-bottom:14px">
    <div class="card kpi"><div class="lbl">Spend total</div><div class="val">${eur(tot.spend)}</div>
      <div class="delta flat"><span>budget/jour planifié ${eur(d.budget.planned)}</span></div></div>
    <div class="card kpi"><div class="lbl">Revenu attribué</div><div class="val">${eur(tot.rev)}</div>
      <div class="delta flat"><span>${num(d.platforms.reduce((a, p) => a + p.conversions, 0))} conversions</span></div></div>
    <div class="card kpi"><div class="lbl">ROAS mélangé</div><div class="val">${tot.spend ? (tot.rev / tot.spend).toFixed(2) : '—'}</div>
      <div class="delta flat"><span>objectif ≥ 3,0</span></div></div>
    <div class="card kpi"><div class="lbl">Plateformes actives</div><div class="val">${d.platforms.length}</div>
      <div class="delta flat"><span>${d.integrations.filter(i => i.status === 'ok').length}/${d.integrations.length} connecteurs OK</span></div></div>
  </div>
  <div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr);margin-bottom:14px">
    <div class="card"><h3>Spend vs ROAS</h3>${donut(d.platforms.map(p => ({label: p.label, value: p.spend})), {size: 170})}
      <div class="hr"></div>${d.platforms.map(p => `<div class="row" style="justify-content:space-between;font-size:12px;padding:3px 0">
        <span>${esc(p.label)}</span><span class="mono">ROAS <b style="color:${p.roas >= 3 ? 'var(--accent)' : p.roas >= 1.5 ? 'var(--amber)' : 'var(--red)'}">${p.roas}</b>
        · CPC ${eur(p.cpc)} · CTR ${pct(p.ctr)}</span></div>`).join('')}</div>
    <div class="card"><h3>Spend journalier</h3>${lineChart([{name: 'Spend', points: d.series.map(p => ({label: dshort(p.day), value: p.value})), color: '#fbbf24'}],
      {h: 210, fmt: v => eur(v)})}
      ${d.anomalies.length ? `<div class="hr"></div><div class="insight warning"><b>Anomalies de CA détectées</b>
        <p>${d.anomalies.slice(0, 3).map(a => `${a.day} : ${eur(a.value)} (z=${a.zscore})`).join(' · ')}</p></div>` : ''}
    </div>
  </div>
  <div class="card" style="margin-bottom:14px"><h3>Campagnes &amp; recommandations</h3>
    ${table(['Campagne', 'Plateforme', {label: 'Spend', right: true}, {label: 'Revenu', right: true},
      {label: 'ROAS', right: true}, {label: 'CPA', right: true}, {label: 'CTR', right: true},
      {label: 'Score', right: true}, 'Recommandation'],
      d.campaigns.map(c => [esc(c.label), tag(c.label.includes('Meta') ? 'meta' : c.label.split(' ')[0].toLowerCase()) || esc(c.platform),
        eur(c.spend), eur(c.revenue), `<b>${c.roas}</b>`, eur(c.cpa), pct(c.ctr),
        `<span class="mono">${c.score}</span>`, tag(c.recommendation === 'à scaler' ? 'ok' : c.recommendation === 'à optimiser' ? 'warn' : 'err', c.recommendation)]))}
  </div>
  <div class="card"><h3>État des connecteurs publicitaires</h3>
    ${d.integrations.map(i => `<div class="ls-row"><span class="dot" style="color:${i.status === 'ok' ? 'var(--accent)' : i.status === 'degraded' ? 'var(--amber)' : 'var(--red)'}"></span>
      <span style="flex:1">${esc(i.name)}</span><span class="dim mono">${i.latency_ms ? i.latency_ms + ' ms' : '—'}</span>
      <span class="dim mono">${pct(i.error_rate * 100)} d'erreurs</span>${tag(i.status)}
      <button class="btn sm" onclick="testIntegration('${i.id}')">Tester</button></div>`).join('')}
  </div>`;
}

async function renderBI() {
  const d = await api('/bi/insights?' + qs());
  const dim = S.biDim || 'store', metric = S.biMetric || 'revenue';
  const q = await api(`/bi/query?dim=${dim}&metric=${metric}&${qs()}`);
  const dims = [['store', 'Magasin'], ['brand', 'Marque'], ['channel', 'Canal'], ['product', 'Produit'], ['platform', 'Plateforme']];
  const metrics = [['revenue', 'CA net'], ['profit', 'Marge'], ['margin_pct', 'Marge %'], ['orders', 'Commandes'], ['units', 'Unités']];
  return `
  <div class="grid" style="grid-template-columns:minmax(0,1.15fr) minmax(0,1fr)">
    <div class="card"><h3>Insights générés automatiquement</h3>
      ${d.insights.map(i => `<div class="insight ${i.severity}" style="margin-bottom:9px">
        <div class="row" style="justify-content:space-between"><b>${esc(i.title)}</b>${tag(i.kind)}</div>
        <p>${esc(i.body)}</p>
        <div class="row" style="justify-content:space-between;margin-top:6px">
          <span class="src">source : ${esc(i.source)}</span>
          <button class="btn sm ghost" onclick="location.hash='${i.link.replace('/', '')}'">Ouvrir →</button></div>
      </div>`).join('')}
    </div>
    <div class="card">
      <h3>Rapport ad-hoc</h3>
      <div class="row" style="margin-bottom:10px">
        <select onchange="S.biDim=this.value;draw()">${dims.map(([k, l]) => `<option value="${k}" ${k === dim ? 'selected' : ''}>Dimension : ${l}</option>`).join('')}</select>
        <select onchange="S.biMetric=this.value;draw()">${metrics.map(([k, l]) => `<option value="${k}" ${k === metric ? 'selected' : ''}>Métrique : ${l}</option>`).join('')}</select>
        <span class="tag info">Total ${metric.includes('pct') ? pct(q.total) : metric === 'units' || metric === 'orders' ? num(q.total) : eur(q.total)}</span>
      </div>
      ${bars(q.rows.slice(0, 9).map(r => ({label: r.label, value: r[metric] || 0})), {h: 200, fmt: v => metric.includes('pct') ? pct(v) : metric === 'units' || metric === 'orders' ? num(v) : eur(v)})}
      <div class="hr"></div>
      ${table(['Libellé', {label: q.metric, right: true}, {label: 'CA net', right: true}, {label: 'Part', right: true}],
        q.rows.slice(0, 12).map(r => [esc(r.label),
          `<b>${metric.includes('pct') ? pct(r[metric]) : metric === 'units' || metric === 'orders' ? num(r[metric]) : eur(r[metric])}</b>`,
          eur(r.revenue), pct(r.share_pct)]))}
      <div class="hr"></div>
      <div class="dim" style="font-size:11px">Toute dimension peut être croisée avec les filtres globaux de l'en-tête :
        les chiffres restent identiques au dashboard car la même couche d'agrégation est utilisée.</div>
    </div>
  </div>`;
}

async function renderStores() {
  const d = await api('/stores?' + qs());
  return `
  <div class="grid g2" style="margin-bottom:14px">
    ${d.stores.map(s => `<div class="card">
      <div class="row" style="justify-content:space-between">
        <div><b style="font-size:14px">${esc(s.name)}</b>
          <div class="dim" style="font-size:11.5px">${esc(s.brand_name)} · ${esc(s.platform)} · ${s.currency} · ${esc(s.market)}</div></div>
        ${tag(s.status)}
      </div>
      <div class="grid g4" style="margin:12px 0">
        <div><div class="dim" style="font-size:10.5px">CA NET 30J</div><b>${eur(s.revenue)}</b></div>
        <div><div class="dim" style="font-size:10.5px">MARGE</div><b>${pct(s.margin_pct)}</b></div>
        <div><div class="dim" style="font-size:10.5px">COMMANDES</div><b>${num(s.orders)}</b></div>
        <div><div class="dim" style="font-size:10.5px">PART DU CA</div><b>${pct(s.share_pct)}</b></div>
      </div>
      <div class="hr"></div>
      <div class="row" style="justify-content:space-between;font-size:11.5px">
        <span class="dim">${s.products} produits · ${s.low_stock ? `<span style="color:var(--amber)">${s.low_stock} en alerte stock</span>` : 'stocks OK'}</span>
        <span class="row" style="gap:6px">${s.integrations.map(i => tag(i.status, i.name.split(' – ')[0])).join('')}</span>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn sm" onclick="editStore('${s.id}')">Configurer</button>
        <button class="btn sm danger" onclick="toggleStore('${s.id}','${s.status === 'active' ? 'disabled' : 'active'}')">
          ${s.status === 'active' ? 'Désactiver' : 'Réactiver'}</button>
      </div>
    </div>`).join('')}
  </div>
  <div class="card"><h3>Marques</h3>
    ${table(['Marque', 'Description', {label: 'Magasins', right: true}],
      (await api('/brands')).brands.map(b => [`<b>${esc(b.name)}</b>`, `<span class="muted">${esc(b.description)}</span>`, num(b.stores)]))}
  </div>`;
}

async function renderOps() {
  const tab = S.opsTab;
  const tabs = [['products', 'Produits & stocks'], ['orders', 'Commandes'], ['customers', 'Clients'],
    ['tickets', 'Support'], ['tasks', 'Kanban']];
  let body = '';
  if (tab === 'products') {
    const d = await api('/products');
    body = `<div class="card"><h3>Catalogue — ${d.products.filter(p => p.alert).length} alerte(s) de stock</h3>
      ${table(['Produit', 'SKU', 'Magasin', {label: 'Stock', right: true}, {label: 'Seuil', right: true},
        {label: 'Prix', right: true}, {label: 'Marge %', right: true}, {label: 'Vendus', right: true}, 'État'],
        d.products.map(p => [`<b>${esc(p.name)}</b>`, `<span class="mono dim">${esc(p.sku)}</span>`, esc(p.store_name),
          `<b style="color:${p.alert ? 'var(--amber)' : 'inherit'}">${p.stock}</b>`, p.reorder_at, eur(p.price),
          pct(p.margin_pct_), num(p.units_sold), p.alert ? tag('warning', 'réassort') : tag('ok', 'OK')]))}</div>`;
  } else if (tab === 'orders') {
    const d = await api('/orders?limit=80');
    body = `<div class="card"><h3>Commandes récentes</h3>
      ${table(['ID', 'Date', 'Magasin', 'Client', 'Canal', {label: 'Brut', right: true}, {label: 'Net', right: true}, 'Statut'],
        d.orders.map(o => [`<span class="mono dim">${o.id.slice(-6)}</span>`, dt(o.created_at), esc(o.store_name),
          esc(o.customer_name), esc(o.channel), eur(o.gross), eur(o.gross - o.discount - o.refunds), tag(o.status)]))}</div>`;
  } else if (tab === 'customers') {
    const d = await api('/customers');
    body = `<div class="grid g4" style="margin-bottom:14px">
      ${[['Clients', num(d.customers.length)], ['VIP', num(d.customers.filter(c => c.segment === 'VIP').length)],
        ['CLV moyenne', eur(d.customers.reduce((a, c) => a + (c.clv || 0), 0) / (d.customers.length || 1))],
        ['Répétition', pct(d.customers.filter(c => c.orders > 1).length / (d.customers.length || 1) * 100)]]
        .map(([l, v]) => `<div class="card kpi"><div class="lbl">${l}</div><div class="val">${v}</div></div>`).join('')}
      </div>
      <div class="card"><h3>Segmentation</h3>
      ${table(['Client', 'Pays', 'Segment', {label: 'Commandes', right: true}, {label: 'CA', right: true}, {label: 'CLV', right: true}],
        d.customers.map(c => [`<b>${esc(c.name)}</b>`, c.country, tag(c.segment === 'VIP' ? 'violet' : c.segment === 'nouveau' ? 'info' : 'ok', c.segment),
          num(c.orders), eur(c.revenue), eur(c.clv)]))}</div>`;
  } else if (tab === 'tickets') {
    const d = await api('/tickets');
    body = d.tickets.length ? `<div class="card"><h3>Boîte support</h3>
      ${d.tickets.map(t => `<div class="insight ${t.priority === 'high' ? 'critical' : 'info'}" style="margin-bottom:10px">
        <div class="row" style="justify-content:space-between"><b>${esc(t.subject)}</b>
          <span class="row" style="gap:6px">${tag(t.priority)}${tag(t.status)}</span></div>
        <p>${esc(t.body)}</p>
        ${t.ai_reply ? `<div class="src" style="margin-top:8px"><b style="color:var(--violet)">Réponse IA proposée</b><br>${esc(t.ai_reply)}</div>` : ''}
      </div>`).join('')}</div>` : `<div class="empty">Aucun ticket dans cet environnement.</div>`;
  } else {
    const d = await api('/tasks');
    const cols = [['todo', 'À faire'], ['doing', 'En cours'], ['review', 'En revue'], ['done', 'Terminé']];
    body = `<div class="card"><div class="row" style="justify-content:space-between;margin-bottom:10px">
        <h3 style="margin:0">Projets &amp; tâches</h3>
        <button class="btn sm primary" onclick="openTaskModal()">+ Nouvelle tâche</button></div>
      <div class="kb">${cols.map(([k, l]) => `<div class="kb-col"><h4>${l} (${d.tasks.filter(t => t.status === k).length})</h4>
        ${d.tasks.filter(t => t.status === k).map(t => `<div class="kb-card" onclick="moveTask('${t.id}','${k}')"
          style="cursor:pointer;border-left:2px solid ${t.priority === 'high' ? 'var(--red)' : t.priority === 'normal' ? 'var(--accent-2)' : 'var(--line-2)'}">
          <div>${esc(t.title)}</div><div class="who">${esc(t.assignee || 'non assigné')} · ${t.due_at || 'sans échéance'}</div></div>`).join('') || '<div class="dim" style="font-size:11.5px">vide</div>'}
        </div>`).join('')}</div></div>`;
  }
  return `<div class="tabs">${tabs.map(([k, l]) => `<div class="tab ${tab === k ? 'active' : ''}" onclick="S.opsTab='${k}';draw()">${l}</div>`).join('')}</div>${body}`;
}

async function renderIntegrations() {
  const d = await api('/integrations');
  return `
  <div class="grid g4" style="margin-bottom:14px">
    <div class="card kpi"><div class="lbl">Santé globale</div><div class="val">${d.health} %</div>
      <div class="gauge" style="--p:${d.health};margin-top:8px"><i></i></div></div>
    <div class="card kpi"><div class="lbl">Connecteurs OK</div><div class="val">${d.by_status.ok || 0}</div>
      <div class="delta flat"><span>sur ${d.integrations.length} configurés</span></div></div>
    <div class="card kpi"><div class="lbl">Dégradés</div><div class="val" style="color:var(--amber)">${d.by_status.degraded || 0}</div>
      <div class="delta flat"><span>latence ou erreurs partielles</span></div></div>
    <div class="card kpi"><div class="lbl">En erreur</div><div class="val" style="color:var(--red)">${d.by_status.error || 0}</div>
      <div class="delta flat"><span>action requise</span></div></div>
  </div>
  <div class="card"><h3>Supervision des connexions</h3>
    ${table(['Intégration', 'Type', 'Statut', {label: 'Latence', right: true}, {label: "Taux d'erreur", right: true},
      'Dernière synchro', 'Token expire', ''],
      d.integrations.map(i => [`<b>${esc(i.name)}</b>`, tag(i.kind), tag(i.status),
        i.latency_ms ? i.latency_ms + ' ms' : '—', pct(i.error_rate * 100), dt(i.last_sync),
        i.token_expires ? i.token_expires.slice(0, 10) : '—',
        `<button class="btn sm" onclick="testIntegration('${i.id}')">Tester</button>`]))}
    <div class="insight warning" style="margin-top:12px"><b>Aucune donnée fictive en production</b>
      <p>Quand un connecteur est en erreur, ses métriques sont affichées comme indisponibles et une alerte critique est émise — elles ne sont jamais extrapolées.</p></div>
  </div>`;
}

async function renderReports() {
  const d = await api('/reports');
  return `
  <div class="grid" style="grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)">
    <div class="card"><h3>Rapports disponibles</h3>
      ${d.catalog.map(r => `<div class="ls-row"><div style="flex:1"><b>${esc(r.name)}</b>
        <div class="dim" style="font-size:11.5px">${r.sections.join(' · ')}</div></div>
        ${tag(r.format === 'PDF' ? 'err' : r.format === 'XLSX' ? 'ok' : 'info', r.format)}
        <span class="dim" style="font-size:11.5px;width:120px">${esc(r.cadence)}</span>
        <button class="btn sm" onclick="previewReport('${r.id}')">Aperçu</button></div>`).join('')}
      <div class="hr"></div>
      <h3>Envois programmés</h3>
      ${d.schedules.map(s => `<div class="ls-row"><span style="flex:1">${esc(s.report)}</span>
        <span class="mono dim">${esc(s.recipients)}</span><span class="tag info">${esc(s.next_run)}</span></div>`).join('')}
    </div>
    <div class="card"><h3>Aperçu de la synthèse IA</h3>
      <div class="dim" style="font-size:11.5px">${esc(d.preview.title)}</div>
      <div class="hr"></div>
      <div class="ans" style="font-size:12.5px">${d.preview.summary.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>')}</div>
      <div class="hr"></div>
      <div class="grid g2">
        ${Object.entries(d.preview.kpis).map(([k, v]) => `<div><div class="dim" style="font-size:10.5px">${k.toUpperCase()}</div>
          <b>${k.includes('pct') ? pct(v) : k === 'orders' ? num(v) : k === 'roas' ? v : eur(v)}</b></div>`).join('')}
      </div>
      <div class="hr"></div>
      <button class="btn primary" onclick="toast('Génération du PDF lancée (démo)')">Générer le PDF</button>
      <button class="btn" onclick="toast('Export CSV prêt (démo)')">Exporter CSV</button>
    </div>
  </div>`;
}

async function renderAgents() {
  const d = await api('/agents');
  const g = d.agents;
  return `
  ${d.kill_switch ? `<div class="insight critical" style="margin-bottom:14px"><b>Kill switch actif</b>
    <p>Toute exécution d'agent est refusée par le backend (HTTP 423). Désactivez-le depuis l'en-tête pour reprendre.</p></div>` : ''}
  <div class="grid g4" style="margin-bottom:14px">
    <div class="card kpi"><div class="lbl">Agents</div><div class="val">${g.length}</div>
      <div class="delta flat"><span>${g.filter(a => a.status === 'active').length} actifs · ${g.filter(a => a.layer === 'v2').length} en V2</span></div></div>
    <div class="card kpi"><div class="lbl">Exécutions</div><div class="val">${num(d.totals.runs)}</div>
      <div class="delta flat"><span>sur 14 derniers jours</span></div></div>
    <div class="card kpi"><div class="lbl">Taux de succès</div><div class="val">${d.totals.success_rate} %</div>
      <div class="delta ${d.totals.success_rate > 85 ? 'up' : 'down'}"><b>${d.totals.success_rate > 85 ? '▲' : '▼'}</b><span>objectif 85 %</span></div></div>
    <div class="card kpi"><div class="lbl">Coût LLM</div><div class="val">$${d.totals.cost_usd}</div>
      <div class="delta flat"><span>tokens facturés</span></div></div>
  </div>
  <div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;margin-bottom:10px">
    <h3 style="margin:0">Registre des agents</h3>
    <button class="btn sm primary" onclick="openAgentModal()">+ Créer un agent</button></div>
    <div class="grid g3">
    ${g.map(a => `<div class="card" style="background:var(--panel-2)">
      <div class="row" style="justify-content:space-between">
        <div><b>${esc(a.name)}</b><div class="dim" style="font-size:11px">${esc(a.role)}</div></div>
        <div class="row" style="gap:5px">${tag(a.layer === 'v1' ? 'violet' : 'info', a.layer.toUpperCase())}${tag(a.status)}</div>
      </div>
      <div class="hr"></div>
      <div class="grid g2" style="gap:8px;font-size:11.5px">
        <div><span class="dim">Succès</span><br><b>${a.stats.success_rate} %</b></div>
        <div><span class="dim">Latence</span><br><b>${num(a.stats.avg_latency_ms)} ms</b></div>
        <div><span class="dim">Runs</span><br><b>${a.stats.runs}</b></div>
        <div><span class="dim">Coût</span><br><b>$${a.stats.cost_usd}</b></div>
      </div>
      <div class="hr"></div>
      <div class="row" style="gap:5px;margin-bottom:8px">${a.tools.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="row">${spark(a.sparkline, a.status === 'failing' ? '#f87171' : '#3ddc97')}</div>
      <div class="row" style="gap:6px">
        <button class="btn sm" onclick="runAgent('${a.id}')">Exécuter</button>
        <button class="btn sm" onclick="setAgentStatus('${a.id}','${a.status === 'active' ? 'paused' : 'active'}')">
          ${a.status === 'active' ? 'Pause' : 'Activer'}</button>
        <button class="btn sm ghost" onclick="showAgent('${a.id}')">Détails</button>
      </div></div>`).join('')}
    </div>
  </div>
  <div class="card"><h3>Dernières exécutions</h3>
    ${table(['Agent', 'Début', 'Statut', {label: 'Latence', right: true}, {label: 'Tokens', right: true}, {label: 'Coût', right: true}, 'Résumé'],
      d.runs.map(r => [esc(r.agent_name), dt(r.started_at), tag(r.status), num(r.latency_ms) + ' ms',
        num(r.tokens), '$' + r.cost_usd, `<span class="muted">${esc(r.summary || '')}</span>`]))}
  </div>`;
}

async function renderMissions() {
  const d = await api('/missions');
  const statusColors = {running: 'info', done: 'ok', paused: 'warn', awaiting_approval: 'warn',
    draft: 'info', cancelled: 'err', failed: 'err'};
  return `
  <div class="grid" style="grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)">
    <div class="card"><h3>Missions</h3>
      ${d.missions.length ? d.missions.map(m => `<div class="insight ${m.status === 'failed' ? 'critical' : m.priority === 'high' ? 'warning' : 'info'}"
        style="margin-bottom:10px">
        <div class="row" style="justify-content:space-between">
          <b>${esc(m.title)}</b>
          <span class="row" style="gap:5px">${tag(m.priority)}${tag(m.status, (statusColors[m.status] ? m.status : m.status).replace('_', ' '))}</span>
        </div>
        <p>${esc(m.objective)}</p>
        <div class="row" style="gap:6px;margin:6px 0">${(m.agents || []).map(a => `<span class="tag violet">◆ ${esc(a)}</span>`).join('')}</div>
        <div class="gauge" style="--p:${Math.min(100, m.progress_pct)}"><i></i></div>
        <div class="row" style="justify-content:space-between;margin-top:6px;font-size:11px">
          <span class="dim mono">${num(m.token_used)} / ${num(m.token_budget)} tokens · ${m.progress_pct} %</span>
          <span class="row" style="gap:5px">
            ${m.status !== 'running' ? `<button class="btn sm" onclick="missionAction('${m.id}','${m.status === 'paused' ? 'resume' : m.status === 'failed' ? 'retry' : 'start'}')">▶ Démarrer</button>` : ''}
            ${m.status === 'running' ? `<button class="btn sm" onclick="missionAction('${m.id}','pause')">⏸ Pause</button>` : ''}
            <button class="btn sm ghost" onclick="showMission('${m.id}')">Journal</button>
            <button class="btn sm danger" onclick="missionAction('${m.id}','cancel')">Annuler</button>
          </span></div>
      </div>`).join('') : '<div class="empty">Aucune mission.</div>'}
    </div>
    <div class="card"><h3>Nouvelle mission</h3>
      <label class="field">Titre<input type="text" id="m-title" placeholder="Ex. Réduire le CAC sur TikTok"></label>
      <label class="field" style="margin-top:8px">Objectif (langage naturel)
        <textarea id="m-objective" rows="4" placeholder="Décrivez le résultat attendu, les contraintes, le budget…"></textarea></label>
      <div class="row" style="margin-top:8px">
        <label class="field">Priorité<select id="m-priority"><option>low</option><option selected>medium</option><option>high</option></select></label>
        <label class="field">Budget tokens<input type="text" id="m-budget" value="60000"></label>
      </div>
      <div class="row" style="margin-top:10px"><button class="btn primary" onclick="createMission()">Créer la mission</button></div>
      <div class="insight info" style="margin-top:12px"><b>Gouvernance</b>
        <p>Une mission prioritaire « high » ou dotée d'un budget &gt; 100 000 tokens passe automatiquement en
        <i>awaiting approval</i> : elle ne démarre qu'après validation humaine.</p></div>
    </div>
  </div>`;
}

async function renderWorkflows() {
  const d = await api('/workflows');
  const runs = await api('/workflows/runs');
  const sel = S.wfId || d.workflows[0]?.id;
  const wf = d.workflows.find(w => w.id === sel) || d.workflows[0];
  return `
  <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr)">
    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:10px">
        <div><h3 style="margin:0">${esc(wf?.name || '')}</h3>
          <div class="dim" style="font-size:11.5px">${esc(wf?.description || '')}</div></div>
        <div class="row" style="gap:6px">${tag(wf?.status)}${tag('info', wf?.trigger.type)}
          <button class="btn sm primary" onclick="runWorkflow('${wf?.id}',false)">Exécuter</button>
          <button class="btn sm" onclick="runWorkflow('${wf?.id}',true)">Simuler</button></div>
      </div>
      <div class="canvas" id="canvas">
        ${(wf?.edges || []).map(e => {
          const a = wf.nodes.find(n => n.id === e.from), b = wf.nodes.find(n => n.id === e.to);
          if (!a || !b) return '';
          const x1 = a.x + 168, y1 = a.y + 26, x2 = b.x, y2 = b.y + 26;
          return `<svg style="position:absolute;inset:0;width:1200px;height:380px;pointer-events:none">
            <path d="M${x1},${y1} C${x1 + 40},${y1} ${x2 - 40},${y2} ${x2},${y2}" stroke="#3a4a60" stroke-width="1.6" fill="none"/>
            <circle cx="${x2}" cy="${y2}" r="3" fill="#3ddc97"/></svg>`;
        }).join('')}
        ${(wf?.nodes || []).map(n => `<div class="node ${n.type}" style="left:${n.x}px;top:${n.y}px"
          onclick="selectNode('${n.id}')"><div class="nt">${n.type}</div><b>${esc(n.label)}</b>
          <div class="dim mono" style="font-size:9.5px">${esc(JSON.stringify(n.config).slice(0, 46))}</div></div>`).join('')}
      </div>
      <div class="row" style="margin-top:10px;gap:6px">
        <span class="tag">trigger</span><span class="tag">condition</span><span class="tag violet">agent</span>
        <span class="tag warn">approval</span><span class="tag">action</span><span class="tag">notify</span>
        <span class="dim" style="font-size:11px;margin-left:auto">Canvas read-only dans la démo — l'édition glisser-déposer est spécifiée pour la V2 cible.</span>
      </div>
    </div>
    <div>
      <div class="card" style="margin-bottom:14px"><h3>Workflows</h3>
        ${d.workflows.map(w => `<div class="ls-row" style="cursor:pointer" onclick="S.wfId='${w.id}';draw()">
          <span style="flex:1"><b>${esc(w.name)}</b><div class="dim" style="font-size:11px">${w.nodes.length} nœuds · ${w.run_count} exécutions</div></span>
          ${tag(w.status)}
          <button class="btn sm ghost" onclick="event.stopPropagation();toggleWorkflow('${w.id}','${w.status === 'active' ? 'paused' : 'active'}')">
            ${w.status === 'active' ? '⏸' : '▶'}</button></div>`).join('')}
      </div>
      <div class="card"><h3>Journal d'exécution</h3>
        ${runs.runs.length ? runs.runs.slice(0, 4).map(r => `<div style="margin-bottom:12px">
          <div class="row" style="justify-content:space-between"><b style="font-size:12px">${esc(r.workflow)}</b>
            ${tag(r.status)}</div>
          <div class="mono dim" style="font-size:10.5px;margin:3px 0 6px">${dt(r.started_at)} · ${r.id.slice(-6)}</div>
          ${r.log.map(l => `<div class="row" style="gap:8px;font-size:11px;padding:2px 0">
            <span style="width:14px;text-align:center;color:${l.status === 'failed' ? 'var(--red)' : l.status === 'waiting' ? 'var(--amber)' : 'var(--accent)'}">●</span>
            <span style="flex:1">${esc(l.node)}</span><span class="dim mono">${l.ms ? l.ms + ' ms' : '—'}</span>
            <span class="dim" style="font-size:10px">${esc(l.detail)}</span></div>`).join('')}
        </div>`).join('') : '<div class="empty">Aucune exécution.</div>'}
      </div>
    </div>
  </div>`;
}

async function renderApprovals() {
  const d = await api('/approvals');
  const labels = {pending: 'En attente', approved: 'Approuvée', rejected: 'Refusée', changes_requested: 'Modifications demandées'};
  return `
  <div class="grid" style="grid-template-columns:minmax(0,1.5fr) minmax(0,1fr)">
    <div class="card"><h3>${d.pending} demande(s) en attente</h3>
      ${d.approvals.length ? d.approvals.map(a => `<div class="insight ${a.risk === 'high' ? 'critical' : a.risk === 'medium' ? 'warning' : 'info'}"
        style="margin-bottom:12px">
        <div class="row" style="justify-content:space-between"><b>${esc(a.action)}</b>
          <span class="row" style="gap:5px">${tag(a.risk, 'risque ' + a.risk)}${tag(a.status === 'pending' ? 'pending' : a.status === 'approved' ? 'ok' : 'err', labels[a.status])}</span></div>
        <p><b>Demandeur :</b> ${esc(a.requested_by)} · ${dt(a.requested_at)}</p>
        <p><b>Paramètres :</b> <span class="mono" style="font-size:11px">${esc(JSON.stringify(a.params))}</span></p>
        <p><b>Justification :</b> ${esc(a.justification)}</p>
        <p><b>Impact attendu :</b> ${esc(a.expected_impact)}</p>
        ${a.decision_note ? `<p class="dim"><b>Décision :</b> ${esc(a.decision_note)} (${esc(a.decided_by)})</p>` : ''}
        ${a.status === 'pending' ? `<div class="row" style="margin-top:8px">
          <button class="btn sm primary" onclick="decide('${a.id}','approve')">Approuver</button>
          <button class="btn sm danger" onclick="decide('${a.id}','reject')">Refuser</button>
          <button class="btn sm" onclick="decide('${a.id}','changes')">Demander des modifications</button></div>` : ''}
      </div>`).join('') : '<div class="empty">Aucune demande sur cet environnement.</div>'}
    </div>
    <div class="card"><h3>Règles de gouvernance</h3>
      ${[['Changement de budget publicitaire', 'manager', 'Approbation 1 niveau'],
        ['Publication de campagne', 'admin', 'Approbation 1 niveau + preuve ROAS'],
        ['Modification de prix catalogue', 'manager', 'Approbation + impact marge'],
        ['Suppression de données', 'owner', 'Double validation + journal'],
        ['Démarrage de mission > 100k tokens', 'manager', 'Automatique'],
        ['Kill switch', 'admin', 'Confirmation textuelle obligatoire']]
        .map(([a, r, rule]) => `<div class="ls-row"><span style="flex:1;font-size:12px">${a}</span>
          <span class="pill-role ${r}">${r}</span><span class="dim" style="font-size:11px">${rule}</span></div>`).join('')}
      <div class="hr"></div>
      <div class="insight info"><b>Re-validation avant exécution</b>
        <p>Les droits de l'approbateur sont vérifiés à nouveau au moment de l'exécution de l'action, pas seulement à sa création.</p></div>
    </div>
  </div>`;
}

async function renderTeam() {
  const d = await api('/team');
  const modules = ['dashboard', 'analytics', 'finance', 'ads', 'bi', 'agents', 'missions', 'workflows',
    'operations', 'integrations', 'reports', 'approvals', 'team', 'kill_switch'];
  return `
  <div class="card" style="margin-bottom:14px"><h3>Utilisateurs</h3>
    ${table(['Membre', 'Email', 'Rôle', 'Périmètre magasins'],
      d.users.map(u => [`<div class="row"><span class="avatar">${esc(u.name.split(' ').map(x => x[0]).join('').slice(0, 2))}</span>
        <b>${esc(u.name)}</b></div>`, `<span class="mono dim">${esc(u.email)}</span>`,
        `<span class="pill-role ${u.role}">${u.role}</span>`,
        u.stores.includes('*') ? '<span class="tag ok">tous</span>' : u.stores.map(s => `<span class="tag">${esc(s)}</span>`).join(' ')]))}
  </div>
  <div class="card" style="margin-bottom:14px"><h3>Matrice des permissions</h3>
    <div class="table-wrap"><table><thead><tr><th>Module</th>
      ${['owner', 'admin', 'manager', 'analyst', 'operator', 'viewer'].map(r => `<th class="right">${r}</th>`).join('')}
    </tr></thead><tbody>${modules.map(m => `<tr><td>${m}</td>
      ${['owner', 'admin', 'manager', 'analyst', 'operator', 'viewer'].map(r => {
        const perm = d.roles[r];
        const ok = perm.includes('*') || perm.includes(m);
        return `<td class="right">${ok ? '<span style="color:var(--accent)">✓</span>' : '<span class="dim">—</span>'}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>
  </div>
  <div class="grid g3">
    <div class="card"><h3>Authentification</h3>
      <div class="ls-row"><span style="flex:1">JWT + refresh</span>${tag('ok', 'actif')}</div>
      <div class="ls-row"><span style="flex:1">2FA (TOTP)</span>${tag('warn', 'à activer')}</div>
      <div class="ls-row"><span style="flex:1">SSO / LDAP</span>${tag('info', 'V2 cible')}</div>
      <div class="ls-row"><span style="flex:1">Sessions Redis</span>${tag('info', 'V2 cible')}</div>
    </div>
    <div class="card"><h3>Isolation des données</h3>
      <div class="insight ${S.env === 'sim' ? 'warning' : 'info'}">
        <b>Environnement ${S.env === 'sim' ? 'simulation' : 'production'}</b>
        <p>Chaque requête porte un filtre <span class="mono">env</span> non contournable côté API : aucune ligne
        simulée ne peut apparaître dans une vue de production, et inversement.</p></div>
      <div class="hr"></div>
      <button class="btn" onclick="toggleEnv()">Basculer vers ${S.env === 'sim' ? 'la production' : 'la simulation'}</button>
    </div>
    <div class="card"><h3>Kill switch &amp; simulation</h3>
      <div class="ls-row"><span style="flex:1">Kill switch global</span>
        ${S.meta.kill_switch ? tag('err', 'ACTIF') : tag('ok', 'inactif')}</div>
      <div class="ls-row"><span style="flex:1">Mode simulation</span>
        ${S.env === 'sim' ? tag('warn', 'actif') : tag('ok', 'inactif')}</div>
      <div class="hr"></div>
      <div class="dim" style="font-size:11.5px">Le kill switch est vérifié côté backend au démarrage de chaque
        exécution d'agent ou de workflow ; l'interface ne fait que refléter cet état.</div>
    </div>
  </div>`;
}

async function renderAudit() {
  const d = await api('/audit?limit=200');
  return `<div class="card"><h3>Journal d'audit — ${d.entries.length} entrées</h3>
    ${table(['Horodatage', 'Acteur', 'Action', 'Cible', 'Détail'],
      d.entries.map(e => [`<span class="mono dim">${dt(e.at)}</span>`, esc(e.actor),
        `<b>${esc(e.action)}</b>`, `<span class="mono dim">${esc(e.target || '—')}</span>`,
        `<span class="muted">${esc((e.detail || '').slice(0, 70))}</span>`]))}
    ${d.entries.length ? '' : `<div class="empty">Aucune action tracée pour l'instant : approuvez une demande ou
      lancez un agent pour alimenter la piste d'audit.</div>`}
  </div>`;
}

/* ---------------------------------------------------------------- actions */
async function testIntegration(id) {
  if (!needPerm('integrations', 'intégrations')) return;
  try {
    const r = await api(`/integrations/${id}/test`, {method: 'POST'});
    toast(r.message, r.ok ? '' : 'err'); draw();
  } catch (e) { toast(e.message, 'err'); }
}
let envBusy = false;
async function toggleEnv() {
  if (envBusy) return;
  envBusy = true;
  const target = S.env === 'sim' ? 'prod' : 'sim';
  try {
    await api('/env', {method: 'POST', body: JSON.stringify({env: target})});
    // état local mis à jour immédiatement : pas de fenêtre de course si double-clic
    S.env = target;
    S.stores = []; S.brands = []; S.channels = []; S.platforms = []; S.start = S.end = null;
    const pill = $('#env-pill');
    pill.className = 'env-pill ' + (target === 'sim' ? 'sim' : 'prod');
    $('#env-label').textContent = target === 'sim' ? 'Simulation' : 'Production';
    toast(target === 'sim' ? 'Mode simulation — données fictives isolées' : 'Retour en production', 'warn');
    await draw();
  } catch (e) {
    toast(e.message, 'err');
  } finally { envBusy = false; }
}
function needPerm(module, label) {
  if (can(module)) return true;
  toast(`Action réservée : permission « ${label || module} » requise`, 'err');
  return false;
}
async function decide(id, decision) {
  if (!needPerm('approvals', 'approbations')) return;
  let note = '';
  if (decision === 'reject') {
    note = prompt('Motif du refus (obligatoire) :') || '';
    if (!note.trim()) { toast('Un motif est obligatoire pour refuser', 'err'); return; }
  } else if (decision === 'changes') {
    note = prompt('Modifications demandées :') || '';
  } else {
    note = prompt('Note d\'approbation (optionnelle) :') || '';
  }
  try {
    await api(`/approvals/${id}/decide`, {method: 'POST', body: JSON.stringify({decision, note, actor: S.meta.current_user.id})});
    toast('Décision enregistrée'); draw();
  } catch (e) { toast(e.message, 'err'); }
}
async function runAgent(id) {
  if (!needPerm('agents', 'agents')) return;
  try {
    const r = await api(`/agents/${id}/run`, {method: 'POST', body: JSON.stringify({actor: S.meta.current_user.id})});
    toast(r.ok ? 'Exécution terminée avec succès' : 'Exécution en échec (simulée)', r.ok ? '' : 'err');
    draw();
  } catch (e) { toast(e.message, 'err'); }
}
async function setAgentStatus(id, status) {
  await api(`/agents/${id}/status`, {method: 'POST', body: JSON.stringify({status})});
  toast('Agent ' + (status === 'active' ? 'activé' : 'mis en pause')); draw();
}
async function missionAction(id, action) {
  if (!needPerm('missions', 'missions')) return;
  try {
    await api(`/missions/${id}/${action}`, {method: 'POST', body: JSON.stringify({actor: S.meta.current_user.id})});
    toast('Mission : ' + action); draw();
  } catch (e) { toast(e.message, 'err'); }
}
async function createMission() {
  const body = {
    title: $('#m-title').value.trim(),
    objective: $('#m-objective').value.trim(),
    priority: $('#m-priority').value,
    token_budget: parseInt($('#m-budget').value || '60000', 10),
    actor: S.meta.current_user.id,
  };
  if (body.title.length < 3 || body.objective.length < 5) { toast('Titre et objectif requis', 'err'); return; }
  try {
    const r = await api('/missions', {method: 'POST', body: JSON.stringify(body)});
    toast(r.status === 'awaiting_approval' ? 'Mission créée — validation humaine requise' : 'Mission créée (brouillon)',
      r.status === 'awaiting_approval' ? 'warn' : '');
    draw();
  } catch (e) { toast(e.message, 'err'); }
}
async function runWorkflow(id, simulate) {
  if (!needPerm('workflows', 'workflows')) return;
  try {
    const r = await api(`/workflows/${id}/run`, {method: 'POST', body: JSON.stringify({simulate})});
    toast(simulate ? 'Simulation exécutée' : `Workflow : ${r.status}`, r.status === 'failed' ? 'err' : '');
    draw();
  } catch (e) { toast(e.message, 'err'); }
}
async function toggleWorkflow(id, status) {
  await api(`/workflows/${id}/status`, {method: 'POST', body: JSON.stringify({status})});
  toast('Workflow ' + status); draw();
}
async function toggleStore(id, status) {
  if (!needPerm('store_admin', 'administration des magasins')) return;
  await api(`/stores/${id}`, {method: 'PATCH', body: JSON.stringify({status})});
  toast('Magasin ' + status); draw();
}
async function moveTask(id, from) {
  const order = ['todo', 'doing', 'review', 'done'];
  const next = order[(order.indexOf(from) + 1) % order.length];
  await api(`/tasks/${id}`, {method: 'PATCH', body: JSON.stringify({status: next})});
  draw();
}
async function showMission(id) {
  const d = await api(`/missions/${id}/events`);
  openModal(`<h2>Journal d'exécution</h2><span class="close" onclick="closeModal()">×</span>
    ${d.events.length ? d.events.map(e => `<div class="ls-row">
      <span class="mono dim" style="width:110px">${dt(e.at)}</span>${tag(e.kind)}
      <span style="flex:1">${esc(e.message)}</span><span class="dim" style="font-size:10.5px">${esc(e.actor || '')}</span></div>`).join('')
      : '<div class="empty">Aucun événement.</div>'}`);
}
function showAgent(id) { draw(); toast('Détails de l\'agent disponibles dans l\'API /api/agents'); }
async function previewReport(id) { toast('Aperçu PDF généré (démo)'); }

function openModal(html) { $('#modal').innerHTML = html; $('#modal').classList.add('show'); $('#overlay').classList.add('show'); }
function closeModal() { $('#modal').classList.remove('show'); $('#overlay').classList.remove('show'); }
window.closeModal = closeModal;

function openTaskModal() {
  openModal(`<h2>Nouvelle tâche</h2><span class="close" onclick="closeModal()">×</span>
    <label class="field">Titre<input type="text" id="t-title" placeholder="Réassort legging…"></label>
    <div class="row" style="margin-top:8px">
      <label class="field">Priorité<select id="t-prio"><option>low</option><option selected>normal</option><option>high</option></select></label>
      <label class="field">Assigné à<input type="text" id="t-who" placeholder="Nom"></label>
      <label class="field">Échéance<input type="date" id="t-due"></label>
    </div>
    <div class="row" style="margin-top:14px"><button class="btn primary" onclick="createTask()">Créer</button></div>`);
}
async function createTask() {
  try {
    await api('/tasks', {method: 'POST', body: JSON.stringify({
      title: $('#t-title').value, priority: $('#t-prio').value, assignee: $('#t-who').value,
      due_at: $('#t-due').value || null, actor: S.meta.current_user.id})});
    closeModal(); toast('Tâche créée'); draw();
  } catch (e) { toast(e.message, 'err'); }
}
window.createTask = createTask;

function openAgentModal() {
  openModal(`<h2>Créer un agent</h2><span class="close" onclick="closeModal()">×</span>
    <div class="grid g2">
      <label class="field">Nom<input type="text" id="a-name" placeholder="Pricing Agent"></label>
      <label class="field">Rôle<input type="text" id="a-role" placeholder="Optimisation des prix"></label>
      <label class="field">Couche<select id="a-layer"><option value="v2">V2 — BI</option><option value="v1">V1 — exécution</option></select></label>
      <label class="field">Modèle<input type="text" id="a-model" value="gpt-4.1-mini"></label>
    </div>
    <label class="field" style="margin-top:8px">Instructions système
      <textarea id="a-prompt" rows="4">Tu es un agent AiPrice. Tu ne cites que les données fournies par les outils BI.</textarea></label>
    <div class="insight info" style="margin-top:12px"><b>Principe de moindre privilège</b>
      <p>Un agent créé démarre en pause et sans outil sensible : il faut explicitement l'activer, ce qui est journalisé.</p></div>
    <div class="row" style="margin-top:14px"><button class="btn primary" onclick="createAgent()">Créer</button></div>`);
}
async function createAgent() {
  try {
    await api('/agents', {method: 'POST', body: JSON.stringify({
      name: $('#a-name').value, role: $('#a-role').value, layer: $('#a-layer').value,
      model: $('#a-model').value, system_prompt: $('#a-prompt').value,
      tools: ['bi.query'], actor: S.meta.current_user.id})});
    closeModal(); toast('Agent créé en pause'); draw();
  } catch (e) { toast(e.message, 'err'); }
}
window.createAgent = createAgent;

function editStore(id) {
  const s = null;
  openModal(`<h2>Configurer le magasin</h2><span class="close" onclick="closeModal()">×</span>
    <p class="dim" style="font-size:12px">L'édition complète (devise, marché, plateforme, statut) passe par
      <span class="mono">PATCH /api/stores/{id}</span>. La démo expose le changement de statut et la devise.</p>
    <div class="row"><label class="field">Statut<select id="s-status"><option value="active">actif</option>
      <option value="disabled">désactivé</option></select></label>
      <label class="field">Devise<select id="s-currency"><option>EUR</option><option>USD</option></select></label></div>
    <div class="row" style="margin-top:14px"><button class="btn primary" onclick="saveStore('${id}')">Enregistrer</button></div>`);
}
async function saveStore(id) {
  await api(`/stores/${id}`, {method: 'PATCH', body: JSON.stringify({status: $('#s-status').value, currency: $('#s-currency').value})});
  closeModal(); toast('Magasin mis à jour'); draw();
}
window.editStore = editStore; window.saveStore = saveStore;
window.toggleStore = toggleStore; window.toggleEnv = toggleEnv; window.decide = decide;
window.runAgent = runAgent; window.setAgentStatus = setAgentStatus; window.missionAction = missionAction;
window.createMission = createMission; window.runWorkflow = runWorkflow; window.toggleWorkflow = toggleWorkflow;
window.testIntegration = testIntegration; window.moveTask = moveTask; window.showMission = showMission;
window.showAgent = showAgent; window.previewReport = previewReport; window.openTaskModal = openTaskModal;
window.openAgentModal = openAgentModal; window.selectNode = () => {};

/* ---------------------------------------------------------------- command bar */
async function ask(q) {
  const box = $('#cmd-results');
  box.classList.add('show');
  box.innerHTML = `<div class="dim" style="font-size:12px">Analyse en cours…</div>`;
  try {
    const r = await api('/analyst/ask', {method: 'POST', body: JSON.stringify({question: q, actor: S.meta.current_user.id})});
    const html = r.answer.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n\n/g, '<br><br>').replace(/\n/g, '<br>')
      .replace(/_Sources : (.+?)_\./g, '<div class="src">Sources : $1</div>');
    let chartHtml = '';
    if (r.chart?.type === 'bar') chartHtml = bars(r.chart.data.map(d => ({label: d.label, value: d.value})), {h: 150, fmt: v => eur(v)});
    else if (r.chart?.type === 'line') chartHtml = lineChart([{name: 'CA net', points: r.chart.data.map(d => ({label: dshort(d.label), value: d.value}))}], {h: 150, fmt: v => eur(v)});
    else if (r.chart?.type === 'scatter') chartHtml = bars(r.chart.data.map(d => ({label: d.label, value: d.y})), {h: 150, fmt: v => v.toFixed(2)});
    else if (r.chart?.type === 'forecast') chartHtml = lineChart([{name: 'Prévu', points: r.chart.data.map(d => ({label: dshort(d.label), value: d.value})), color: '#a78bfa', dashed: true},
      {name: 'Historique', points: (r.chart.history || []).map(d => ({label: dshort(d.label), value: d.value}))}], {h: 150, fmt: v => eur(v)});
    else if (r.chart?.type === 'waterfall') chartHtml = '';
    box.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:6px">
        <span class="tag violet">intention : ${esc(r.intent)}</span>
        <span class="tag ${r.mode === 'llm' ? 'warn' : 'ok'}">${r.mode === 'llm' ? 'LLM + faits vérifiés' : 'moteur déterministe'}</span>
        <span class="dim" style="font-size:10.5px">${esc(r.guardrail)}</span></div>
      <div class="ans">${html}</div>${chartHtml ? `<div class="hr"></div>${chartHtml}` : ''}
      <div class="row" style="margin-top:8px"><button class="btn sm ghost" onclick="closeCmd()">Fermer</button></div>`;
  } catch (e) { box.innerHTML = `<div class="toast err">${esc(e.message)}</div>`; }
}
function closeCmd() { $('#cmd-results').classList.remove('show'); }
window.closeCmd = closeCmd;

/* ---------------------------------------------------------------- boot */
$('#cmd-form').addEventListener('submit', e => {
  e.preventDefault();
  const q = $('#cmd-input').value.trim();
  if (q) ask(q);
});
$$('.chip').forEach(c => c.addEventListener('click', () => { $('#cmd-input').value = c.textContent; ask(c.textContent); }));
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault(); $('#cmd-input').focus();
  }
  if (e.key === 'Escape') { closeModal(); closeCmd(); }
});
$('#overlay').addEventListener('click', closeModal);
$('#filters-btn').addEventListener('click', () => {
  S.filtersOpen = !S.filtersOpen;
  $('#filters-btn').classList.toggle('primary', S.filtersOpen);
  draw();
});
$('#env-pill').addEventListener('click', toggleEnv);
$('#kill-btn').addEventListener('click', async () => {
  if (S.meta.kill_switch) {
    await api('/kill-switch', {method: 'POST', body: JSON.stringify({on: false})});
    toast('Kill switch désactivé'); draw(); return;
  }
  const reason = prompt('Motif de l\'arrêt global :');
  if (reason === null) return;
  const confirm = prompt('Tapez ARRÊTER pour confirmer :');
  if (confirm !== 'ARRÊTER') { toast('Confirmation invalide', 'err'); return; }
  try {
    await api('/kill-switch', {method: 'POST', body: JSON.stringify({on: true, reason, confirm})});
    toast('Kill switch ACTIF : exécutions suspendues', 'err'); draw();
  } catch (e) { toast(e.message, 'err'); }
});
$('#user-select').addEventListener('change', async e => {
  await api('/user', {method: 'POST', body: JSON.stringify({user_id: e.target.value})});
  toast('Utilisateur courant : ' + e.target.selectedOptions[0].textContent.split(' · ')[0]); draw();
});
$$('.nav-item').forEach(n => n.addEventListener('click', () => {
  S.route = n.dataset.route; location.hash = S.route;
  $('#sidebar').classList.remove('open');
}));
window.addEventListener('hashchange', () => {
  const r = location.hash.replace('#', '') || 'dashboard';
  if (r !== S.route && ROUTES[r]) { S.route = r; draw(); }
});
window.addEventListener('resize', () => {
  if (innerWidth < 860) $('#menu-btn').style.display = ''; else $('#menu-btn').style.display = 'none';
});
$('#menu-btn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
window.addEventListener('load', () => {
  if (innerWidth < 860) $('#menu-btn').style.display = '';
  S.route = location.hash.replace('#', '') || 'dashboard';
  if (!ROUTES[S.route]) S.route = 'dashboard';
  draw();
});
window.S = S; window.draw = draw; window.render = render;
window.showTip = showTip; window.hideTip = hideTip;
