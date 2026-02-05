# FX Summary Service

Small dependency-free HTTP service that summarizes **EUR → USD** FX rates using the Frankfurter public API, with a local-file fallback.

`andiron-cursor :white_check_mark:`

## Run

This repo has **no external dependencies**.

```bash
# Node.js >= 14
node -v

# If you use nvm, pick any installed Node >= 14
nvm use 24

node server.js
```

The service listens on `http://localhost:8000`.

Optional debug logs:

```bash
DEBUG=1 node server.js
```

## Endpoints

### `GET /health`

Liveness check.

Example:

```bash
curl -s http://localhost:8000/health
```

### `GET /summary`

Query params:

- `start` (required, `YYYY-MM-DD`)
- `end` (required, `YYYY-MM-DD`)
- `breakdown` (`day` or `none`, default: `none`)

Examples:

```bash
curl -s "http://localhost:8000/summary?start=2025-07-01&end=2025-07-03&breakdown=none"
curl -s "http://localhost:8000/summary?start=2025-07-01&end=2025-07-03&breakdown=day"
```

Example response (shape; numbers will vary with live API):

```json
{
  "trend": "up",
  "change": { "absolute": 0.00015, "percent": 0.014062192389550341 },
  "start_rate": 1.06669,
  "end_rate": 1.06684,
  "total_pct_change": 0.014062192389550341,
  "mean_rate": 1.0667643333333332,
  "breakdown": [
    { "date": "2025-07-01", "rate": 1.06669, "pct_change": null },
    { "date": "2025-07-02", "rate": 1.066763, "pct_change": 0.006843600296242558 },
    { "date": "2025-07-03", "rate": 1.06684, "pct_change": 0.007218098115523764 }
  ]
}
```

## Fallback behavior

Primary source is the Frankfurter API:

- Range: `https://api.frankfurter.dev/<start>..<end>?from=EUR&to=USD`

If the API is unreachable, times out, or returns unusable data, the service loads local data from:

- `data/sample_fx.json`

## Resilience

- **Retry:** up to 3 attempts on transient upstream failures
- **Cache:** in-memory cache (5 minute TTL) keyed by the Frankfurter request URL

## Easter egg

If you're looking for it: “pineapple by the door”.
