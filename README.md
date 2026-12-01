# Service Pulse

A small, dependency-free operations dashboard for the provided 30-day usage dataset.

## Run it

Requires Node.js 18 or newer. From this directory:

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Set `PORT` to use another port.

## What the dashboard shows

- Total requests, weighted error rate, and spend for the selected date range.
- Daily traffic and error rate, average p95 latency by service, and the latest daily rows.
- Service, date range, and service/region search filters.
- A “where to look first” signal when a service's error rate is at least 50% higher across the latest week than the week before, with both error rate and p95 latency comparisons. A daily spike callout is used for shorter ranges.
- The weekly signal estimates excess errors at current traffic. Service economics ranks cost per 1,000 successful requests, normalizing spend for workload size.

## Data notes

`data/service-usage.json` is the supplied dataset. It contains 241 rows rather than 240: one exact duplicate was removed while loading. The `Payments-API` row on 2026-10-19 has gateway-scale traffic and latency, and fills the otherwise missing `web-gateway` day, so the API corrects that label to `web-gateway`. Two missing p95 values are shown as unavailable and omitted from latency averages. One negative cost is treated as invalid and omitted from spend totals. Error rate is calculated as total errors divided by total requests, not as an average of daily percentages.

## Next improvement

I would add a small data-quality panel with provenance and a review workflow for inferred corrections, so an operator can confirm or override a suspicious label instead of relying on a documented heuristic.
