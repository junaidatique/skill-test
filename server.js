"use strict";

const http = require("http");

const { getFxSeries } = require("./fx");
const { computeDailyBreakdown, computeSummary, computeTrend } = require("./metrics");

const PORT = 8000;

const ENABLE_DEBUG_LOGS = process.env.DEBUG === "1" || process.env.DEBUG === "true";

let didLogDebugLog = false;

function debugLog(message) {
  if (!ENABLE_DEBUG_LOGS) return;
  if (!didLogDebugLog) {
    console.log("[Logger::debugLog]");
    didLogDebugLog = true;
  }
  console.log(message);
}

function sendJson(res, statusCode, body) {
  debugLog("[Server::sendJson]");
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(payload);
}

function sendError(res, statusCode, code, message) {
  debugLog("[Server::sendError]");
  sendJson(res, statusCode, {
    error: {
      code,
      message,
    },
  });
}

function normalizeIsoDate(value) {
  debugLog("[Server::normalizeIsoDate]");
  if (typeof value !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const iso = date.toISOString().slice(0, 10);
  if (iso !== value) return null;
  return value;
}

function getSingleQueryParam(searchParams, key) {
  debugLog("[Server::getSingleQueryParam]");
  const values = searchParams.getAll(key);
  if (values.length === 0) return null;
  return values[0];
}

function validateBreakdownParam(breakdownRaw) {
  debugLog("[Server::validateBreakdownParam]");
  if (breakdownRaw == null || breakdownRaw === "") return "none";
  if (breakdownRaw === "day" || breakdownRaw === "none") return breakdownRaw;
  return null;
}

function handleHealth(req, res) {
  debugLog("[Server::handleHealth]");
  if (req.method !== "GET") {
    res.setHeader("allow", "GET");
    sendError(res, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
    return;
  }
  sendJson(res, 200, { ok: true });
}

async function handleSummary(req, res, urlObj) {
  debugLog("[Server::handleSummary]");
  if (req.method !== "GET") {
    res.setHeader("allow", "GET");
    sendError(res, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
    return;
  }

  const startRaw = getSingleQueryParam(urlObj.searchParams, "start");
  const endRaw = getSingleQueryParam(urlObj.searchParams, "end");
  const breakdownRaw = getSingleQueryParam(urlObj.searchParams, "breakdown");

  const start = normalizeIsoDate(startRaw);
  const end = normalizeIsoDate(endRaw);
  if (!start || !end) {
    sendError(
      res,
      400,
      "INVALID_QUERY",
      "Query params 'start' and 'end' are required in YYYY-MM-DD format"
    );
    return;
  }
  if (end < start) {
    sendError(res, 400, "INVALID_QUERY", "'end' must be greater than or equal to 'start'");
    return;
  }

  const breakdown = validateBreakdownParam(breakdownRaw);
  if (!breakdown) {
    sendError(res, 400, "INVALID_QUERY", "Query param 'breakdown' must be 'day' or 'none'");
    return;
  }

  try {
    const { series } = await getFxSeries({ start, end, from: "EUR", to: "USD" });
    const summary = computeSummary(series);
    const trend = computeTrend(summary.total_pct_change);

    const response = {
      trend,
      change: {
        absolute: summary.absolute_change,
        percent: summary.total_pct_change,
      },
      start_rate: summary.start_rate,
      end_rate: summary.end_rate,
      total_pct_change: summary.total_pct_change,
      mean_rate: summary.mean_rate,
    };

    if (breakdown === "day") {
      response.breakdown = computeDailyBreakdown(series);
    }

    sendJson(res, 200, response);
  } catch (err) {
    const code = err && typeof err === "object" && err.code ? String(err.code) : "INTERNAL_ERROR";
    const message =
      err && typeof err === "object" && err.message
        ? String(err.message)
        : "Failed to produce summary";

    // No stack traces to clients.
    sendError(res, 502, code, message);
  }
}

async function handleRequest(req, res) {
  debugLog("[Server::handleRequest]");
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (urlObj.pathname === "/health") {
    handleHealth(req, res);
    return;
  }

  if (urlObj.pathname === "/summary") {
    await handleSummary(req, res, urlObj);
    return;
  }

  sendError(res, 404, "NOT_FOUND", "Route not found");
}

const server = http.createServer((req, res) => {
  debugLog("[Server::createServer]");
  handleRequest(req, res).catch((err) => {
    debugLog("[Server::createServer] unhandled error");
    sendError(res, 500, "INTERNAL_ERROR", "Unexpected server error");
    if (ENABLE_DEBUG_LOGS) console.error(err);
  });
});

server.listen(PORT, () => {
  console.log(`[Server::listen] listening on http://localhost:${PORT}`);
});
