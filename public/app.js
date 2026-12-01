const $ = (selector) => document.querySelector(selector);
const state = { rows: [], requestId: 0 };
const stateDates = { first: '', last: '' };
const fmt = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

function params() {
  const query = new URLSearchParams();
  const service = $('#service-filter').value;
  if (service !== 'all') query.set('service', service);
  if ($('#from-date').value) query.set('from', $('#from-date').value);
  if ($('#to-date').value) query.set('to', $('#to-date').value);
  if ($('#search').value.trim()) query.set('search', $('#search').value.trim());
  return query;
}

async function refresh() {
  const id = ++state.requestId;
  try {
    const response = await fetch(`/api/usage?${params()}`);
    if (!response.ok) throw new Error('Could not load usage data');
    const data = await response.json();
    if (id !== state.requestId) return;
    state.rows = data.rows;
    render(data);
  } catch (error) {
    $('#table-empty').hidden = false;
    $('#table-empty').textContent = 'Unable to load data. Try refreshing the page.';
  }
}

function render(data) {
  const { summary, rows } = data;
  updatePeriodLabel();
  $('#through-date').textContent = data.latestDate ? dateLabel(data.latestDate) : '—';
  $('#requests-value').textContent = compact.format(summary.requests);
  $('#error-value').textContent = `${summary.errorRate.toFixed(2)}%`;
  $('#cost-value').textContent = currency.format(summary.cost);
  $('#days-note').textContent = `${summary.days} days`;
  $('#errors-note').textContent = `${compact.format(summary.errors)} errors`;
  $('#services-note').textContent = `${summary.services} services`;
  $('#table-subtitle').textContent = $('#service-filter').value === 'all' ? 'Daily service breakdown' : `${$('#service-filter').value} · daily breakdown`;
  $('#row-count').textContent = `${rows.length} ROWS`;
  $('#showing-note').textContent = `Showing ${Math.min(rows.length, 12)} of ${rows.length} rows`;
  $('#quality-note').textContent = summary.incompleteLatencyRows || summary.excludedCostRows
    ? `${summary.incompleteLatencyRows ? `${summary.incompleteLatencyRows} latency value${summary.incompleteLatencyRows === 1 ? '' : 's'} missing` : ''}${summary.incompleteLatencyRows && summary.excludedCostRows ? ' · ' : ''}${summary.excludedCostRows ? `${summary.excludedCostRows} invalid cost excluded` : ''}`
    : 'Metrics use the selected date range.';
  renderInsight(data.worsening, data.trendSignal);
  renderChart(rows);
  renderLatency(rows);
  renderEconomics(data.economics || []);
  renderTable(rows);
}

function renderInsight(worsening, trendSignal) {
  const card = $('#insight');
  const metrics = $('#insight-metrics');
  if (!trendSignal && !worsening.length) { card.hidden = true; return; }
  card.hidden = false;
  if (trendSignal) {
    $('#insight-heading').childNodes[0].textContent = 'Where to look first ';
    $('#insight-tag').textContent = '7-DAY DRIFT';
    const { service, previous, recent, recentRange, excessErrors } = trendSignal;
    $('#insight-text').textContent = `${service} has the clearest sustained deterioration. At its prior-week error rate, the latest week would have produced about ${fmt.format(excessErrors)} fewer errors.`;
    $('#insight-rate').textContent = `${previous.errorRate.toFixed(2)}% → ${recent.errorRate.toFixed(2)}%`;
    $('#insight-latency').textContent = previous.p95 != null && recent.p95 != null ? `${Math.round(previous.p95)} → ${Math.round(recent.p95)} ms` : 'Insufficient data';
    $('#insight-excess').textContent = `+${fmt.format(excessErrors)}`;
    metrics.hidden = false;
  } else {
    const item = worsening[0];
    $('#insight-heading').childNodes[0].textContent = 'Where to look first ';
    $('#insight-tag').textContent = 'DAILY SPIKE';
    $('#insight-text').textContent = `${item.service} error rate reached ${item.rate.toFixed(2)}%, up from ${item.previousRate.toFixed(2)}% on the previous day.`;
    metrics.hidden = true;
  }
}

function renderChart(rows) {
  const svg = $('#traffic-chart');
  const empty = $('#chart-empty');
  const byDate = new Map();
  for (const row of rows) {
    if (!byDate.has(row.date)) byDate.set(row.date, { requests: 0, errors: 0 });
    const day = byDate.get(row.date);
    day.requests += row.requests || 0;
    day.errors += row.errors || 0;
  }
  const days = [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, value]) => ({ date, ...value, rate: value.requests ? value.errors / value.requests * 100 : 0 }));
  if (!days.length) { svg.innerHTML = ''; empty.hidden = false; $('#chart-start').textContent = '—'; $('#chart-end').textContent = '—'; return; }
  empty.hidden = true;
  $('#chart-start').textContent = dateLabel(days[0].date, true);
  $('#chart-end').textContent = dateLabel(days.at(-1).date, true);
  const left = 37, right = 748, top = 10, bottom = 198;
  const maxReq = Math.max(...days.map((day) => day.requests), 1);
  const maxRate = Math.max(...days.map((day) => day.rate), 0.01);
  const x = (index) => left + (days.length === 1 ? 0 : index / (days.length - 1) * (right - left));
  const yReq = (value) => bottom - value / maxReq * (bottom - top);
  const yRate = (value) => bottom - value / maxRate * (bottom - top) * .76;
  const requestPoints = days.map((d, i) => `${x(i)},${yReq(d.requests)}`);
  const ratePoints = days.map((d, i) => `${x(i)},${yRate(d.rate)}`);
  const yTicks = [0, .33, .66, 1].map((ratio) => {
    const y = bottom - ratio * (bottom - top);
    return `<line class="grid-line" x1="${left}" x2="${right}" y1="${y}" y2="${y}"/><text class="axis-label" x="0" y="${y + 3}">${compact.format(maxReq * ratio)}</text>`;
  }).join('');
  const dots = days.length < 20 ? days.map((d, i) => `<circle class="chart-point" cx="${x(i)}" cy="${yReq(d.requests)}" r="2.7"><title>${dateLabel(d.date)}: ${fmt.format(d.requests)} requests</title></circle>`).join('') : '';
  svg.innerHTML = `<defs><linearGradient id="areaFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#6288e4" stop-opacity=".19"/><stop offset="100%" stop-color="#6288e4" stop-opacity="0"/></linearGradient></defs>${yTicks}<polygon class="request-area" points="${left},${bottom} ${requestPoints.join(' ')} ${right},${bottom}"/><polyline class="request-line" points="${requestPoints.join(' ')}"/><polyline class="error-line" points="${ratePoints.join(' ')}"/>${dots}`;
}

function renderLatency(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!Number.isFinite(row.p95_ms)) continue;
    if (!grouped.has(row.service)) grouped.set(row.service, []);
    grouped.get(row.service).push(row.p95_ms);
  }
  const values = [...grouped].map(([service, list]) => ({ service, value: list.reduce((a, b) => a + b, 0) / list.length })).sort((a, b) => b.value - a.value);
  const max = Math.max(...values.map((x) => x.value), 1);
  $('#latency-list').innerHTML = values.length ? values.map(({ service, value }) => `<div class="latency-row"><span class="latency-name" title="${escapeHtml(service)}">${escapeHtml(service)}</span><span class="latency-track"><span class="latency-bar" style="display:block;width:${Math.max(value / max * 100, 2)}%"></span></span><span class="latency-value">${Math.round(value)} ms</span></div>`).join('') : '<div class="latency-empty">No latency data for these filters.</div>';
}

function renderEconomics(items) {
  const list = $('#economics-list');
  if (!items.length) { list.innerHTML = '<div class="latency-empty">No valid cost and request data for this selection.</div>'; return; }
  const max = Math.max(...items.map((item) => item.costPerThousand), 0.01);
  list.innerHTML = items.map((item, index) => `<div class="economics-row"><span class="economics-rank">${String(index + 1).padStart(2, '0')}</span><span class="economics-service">${escapeHtml(item.service)}<small>${compact.format(item.successfulRequests)} successful requests · ${item.errorRate.toFixed(2)}% errors</small></span><span class="economics-track"><span class="economics-bar" style="width:${Math.max(item.costPerThousand / max * 100, 2)}%"></span></span><span class="economics-cost">${item.costCoverage < 1 ? '~' : ''}$${item.costPerThousand.toFixed(2)}<small>/ 1K success${item.costCoverage < 1 ? ' · partial cost' : ''}</small></span></div>`).join('');
}

function renderTable(rows) {
  const visible = [...rows].sort((a, b) => b.date.localeCompare(a.date) || a.service.localeCompare(b.service)).slice(0, 12);
  $('#usage-rows').innerHTML = visible.map((row) => `<tr><td>${dateLabel(row.date)}</td><td><span class="service-cell"><i class="service-dot"></i>${escapeHtml(row.service)}</span></td><td class="region-cell">${escapeHtml(row.region)}</td><td class="right">${row.requests == null ? '—' : fmt.format(row.requests)}</td><td class="right ${row.requests && row.errors / row.requests > .01 ? 'rate-cell' : ''}">${row.errors == null ? '—' : fmt.format(row.errors)}</td><td class="right">${row.p95_ms == null ? '—' : `${fmt.format(row.p95_ms)} ms`}</td><td class="right">${row.cost_usd == null ? '—' : `$${row.cost_usd.toFixed(2)}`}</td></tr>`).join('');
  $('#table-empty').hidden = rows.length > 0;
}

function dateLabel(date, short = false) {
  const parsed = new Date(`${date}T00:00:00`);
  return parsed.toLocaleDateString('en-US', short ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]); }

async function init() {
  const response = await fetch('/api/usage');
  const data = await response.json();
  for (const service of data.services) $('#service-filter').insertAdjacentHTML('beforeend', `<option value="${escapeHtml(service)}">${escapeHtml(service)}</option>`);
  const dates = data.rows.map((row) => row.date).sort();
  stateDates.first = dates[0]; stateDates.last = dates.at(-1);
  // Start with the full period present in the dataset, rather than an empty range
  // that looks like a missing filter while the page still displays all rows.
  $('#from-date').value = stateDates.first;
  $('#to-date').value = stateDates.last;
  $('#service-filter').addEventListener('change', refresh);
  $('#from-date').addEventListener('change', () => {
    if ($('#to-date').value && $('#from-date').value > $('#to-date').value) $('#to-date').value = $('#from-date').value;
    refresh();
  });
  $('#to-date').addEventListener('change', () => {
    if ($('#from-date').value && $('#to-date').value < $('#from-date').value) $('#from-date').value = $('#to-date').value;
    refresh();
  });
  $('#search').addEventListener('input', debounce(refresh, 180));
  $('#reset').addEventListener('click', () => { $('#service-filter').value = 'all'; $('#from-date').value = stateDates.first; $('#to-date').value = stateDates.last; $('#search').value = ''; refresh(); });
  window.addEventListener('hashchange', syncActiveNav);
  syncActiveNav();
  document.addEventListener('keydown', (event) => { if (event.key === '/' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#search').focus(); } if (event.key === 'Escape') { $('#search').blur(); } });
  await refresh();
}

function syncActiveNav() {
  const hash = window.location.hash;
  document.querySelectorAll('.nav-item').forEach((link) => {
    const active = hash ? link.hash === hash : link.getAttribute('href') === '/';
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function updatePeriodLabel() {
  const from = $('#from-date').value;
  const to = $('#to-date').value;
  if (from && to) $('#period-label').textContent = `${dateLabel(from, true)} – ${dateLabel(to, true)}`;
  else if (from) $('#period-label').textContent = `From ${dateLabel(from, true)}`;
  else if (to) $('#period-label').textContent = `Through ${dateLabel(to, true)}`;
  else $('#period-label').textContent = 'All available dates';
}

function debounce(fn, delay) { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); }; }
init().catch(() => { $('#table-empty').hidden = false; $('#table-empty').textContent = 'Unable to load data. Try refreshing the page.'; });
