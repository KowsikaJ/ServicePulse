const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

function loadRows() {
  const input = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'service-usage.json'), 'utf8'));
  const seen = new Set();
  const rows = [];
  for (const source of input) {
    const row = { ...source };
    // The lone mixed-case label has gateway-scale traffic and fills that service's missing day.
    if (row.date === '2026-10-19' && row.service === 'Payments-API') row.service = 'web-gateway';
    const key = JSON.stringify(row);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const field of ['requests', 'errors', 'p95_ms', 'cost_usd']) {
      if (row[field] != null && (!Number.isFinite(row[field]) || row[field] < 0)) row[field] = null;
    }
    rows.push(row);
  }
  return rows;
}

const rows = loadRows();

function matches(row, query) {
  if (query.service && query.service !== 'all' && row.service !== query.service) return false;
  if (query.from && row.date < query.from) return false;
  if (query.to && row.date > query.to) return false;
  if (query.search) {
    const text = `${row.service} ${row.region}`.toLowerCase();
    if (!text.includes(query.search.toLowerCase())) return false;
  }
  return true;
}

function summary(data) {
  const sum = (field) => data.reduce((total, row) => total + (Number.isFinite(row[field]) ? row[field] : 0), 0);
  const requests = sum('requests');
  const errors = sum('errors');
  const costs = data.filter((row) => Number.isFinite(row.cost_usd));
  const latencies = data.filter((row) => Number.isFinite(row.p95_ms));
  return {
    requests,
    errors,
    errorRate: requests ? errors / requests * 100 : 0,
    cost: costs.reduce((total, row) => total + row.cost_usd, 0),
    avgP95: latencies.length ? latencies.reduce((total, row) => total + row.p95_ms, 0) / latencies.length : null,
    services: new Set(data.map((row) => row.service)).size,
    days: new Set(data.map((row) => row.date)).size,
    incompleteLatencyRows: data.filter((row) => row.p95_ms == null).length,
    excludedCostRows: data.filter((row) => row.cost_usd == null).length,
  };
}

function serviceEconomics(data) {
  const groups = new Map();
  for (const row of data) {
    if (!groups.has(row.service)) groups.set(row.service, []);
    groups.get(row.service).push(row);
  }
  return [...groups].map(([service, rows]) => {
    const requests = rows.reduce((total, row) => total + (row.requests || 0), 0);
    const errors = rows.reduce((total, row) => total + (row.errors || 0), 0);
    const costs = rows.filter((row) => Number.isFinite(row.cost_usd));
    const cost = costs.reduce((total, row) => total + row.cost_usd, 0);
    const successfulRequests = Math.max(0, requests - errors);
    return {
      service,
      costPerThousand: successfulRequests ? cost / successfulRequests * 1000 : null,
      successfulRequests,
      errorRate: requests ? errors / requests * 100 : 0,
      cost,
      costCoverage: rows.length ? costs.length / rows.length : 0,
    };
  }).filter((row) => row.costPerThousand != null).sort((a, b) => b.costPerThousand - a.costPerThousand);
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/usage') {
    const query = { service: url.searchParams.get('service'), from: url.searchParams.get('from'), to: url.searchParams.get('to'), search: url.searchParams.get('search') || '' };
    const filtered = rows.filter((row) => matches(row, query)).sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
    const latestDate = filtered.reduce((latest, row) => row.date > latest ? row.date : latest, '');
    const latest = latestDate ? filtered.filter((row) => row.date === latestDate) : [];
    const previousDate = [...new Set(filtered.map((row) => row.date))].sort().at(-2);
    const previous = previousDate ? filtered.filter((row) => row.date === previousDate) : [];
    const latestByService = new Map(latest.map((row) => [row.service, row]));
    const worsening = [...latestByService].flatMap(([service, row]) => {
      const before = previous.find((candidate) => candidate.service === service);
      return before && row.errors != null && before.errors != null && row.requests && before.requests
        && row.errors / row.requests > 0.01 && row.errors / row.requests > before.errors / before.requests * 1.5
        ? [{ service, rate: row.errors / row.requests * 100, previousRate: before.errors / before.requests * 100 }]
        : [];
    }).sort((a, b) => b.rate - a.rate);
    const dates = [...new Set(filtered.map((row) => row.date))].sort();
    let trendSignal = null;
    if (dates.length >= 14) {
      const previousDays = new Set(dates.slice(-14, -7));
      const recentDays = new Set(dates.slice(-7));
      const names = [...new Set(filtered.map((row) => row.service))];
      const compare = (service, window) => {
        const sample = filtered.filter((row) => row.service === service && window.has(row.date));
        const requests = sample.reduce((total, row) => total + (row.requests || 0), 0);
        const errors = sample.reduce((total, row) => total + (row.errors || 0), 0);
        const latencies = sample.filter((row) => Number.isFinite(row.p95_ms));
        return {
          requests,
          errors,
          errorRate: requests ? errors / requests * 100 : 0,
          p95: latencies.length ? latencies.reduce((total, row) => total + row.p95_ms, 0) / latencies.length : null,
        };
      };
      trendSignal = names.map((service) => {
        const previous = compare(service, previousDays);
        const recent = compare(service, recentDays);
        return { service, previous, recent };
      }).filter(({ previous, recent }) => previous.errorRate > 0 && recent.errorRate >= 1 && recent.errorRate >= previous.errorRate * 1.5)
        .map((item) => ({ ...item, excessErrors: Math.max(0, Math.round(item.recent.errors - item.recent.requests * item.previous.errorRate / 100)) }))
        .sort((a, b) => b.excessErrors - a.excessErrors)[0] || null;
      if (trendSignal) trendSignal = { ...trendSignal, previousRange: [dates.at(-14), dates.at(-8)], recentRange: [dates.at(-7), dates.at(-1)] };
    }
    return send(res, 200, { rows: filtered, summary: summary(filtered), economics: serviceEconomics(filtered), services: [...new Set(rows.map((row) => row.service))].sort(), latestDate, worsening, trendSignal, dataQuality: ['Removed one exact duplicate row.', 'Corrected the mixed-case Payments-API label on Oct 19 to web-gateway based on its traffic profile and the missing gateway day.', 'Missing latency values are omitted from latency averages; the negative cost is excluded from cost totals.'] });
  }
  const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const file = path.resolve(ROOT, 'public', relative);
  if (!file.startsWith(path.resolve(ROOT, 'public') + path.sep) && file !== path.resolve(ROOT, 'public', 'index.html')) return send(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (error, content) => error ? send(res, 404, { error: 'Not found' }) : send(res, 200, content, MIME[path.extname(file)] || 'application/octet-stream'));
});

server.listen(PORT, () => console.log(`Service Pulse ready at http://localhost:${PORT}`));
