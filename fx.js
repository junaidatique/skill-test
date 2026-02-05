"use strict";

const fs = require("fs");
const https = require("https");
const path = require("path");

const DEFAULT_FROM = "EUR";
const DEFAULT_TO = "USD";

const REQUEST_TIMEOUT_MS = 7_000;
const MAX_ATTEMPTS = 3;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_RESPONSE_BYTES = 1024 * 1024; // 1 MiB

const ENABLE_DEBUG_LOGS = process.env.DEBUG === "1" || process.env.DEBUG === "true";

/** @type {Map<string, { expiresAt: number, value: any }>} */
const responseCache = new Map();

let fallbackPayloadCache = null;
let didLogDebugLog = false;

function debugLog(message) {
  if (!ENABLE_DEBUG_LOGS) return;
  if (!didLogDebugLog) {
    console.log("[Logger::debugLog]");
    didLogDebugLog = true;
  }
  console.log(message);
}

function sleepMs(ms) {
  debugLog("[FxClient::sleepMs]");
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFrankfurterRangeUrl({ start, end, from, to }) {
  debugLog("[FxClient::buildFrankfurterRangeUrl]");
  const encodedFrom = encodeURIComponent(from);
  const encodedTo = encodeURIComponent(to);
  return `https://api.frankfurter.dev/${start}..${end}?from=${encodedFrom}&to=${encodedTo}`;
}

function isRetryableStatus(statusCode) {
  debugLog("[FxClient::isRetryableStatus]");
  if (typeof statusCode !== "number") return false;
  return statusCode === 408 || statusCode === 429 || statusCode >= 500;
}

function toErrorWithCode(code, message, details) {
  debugLog("[FxClient::toErrorWithCode]");
  const err = new Error(message);
  err.code = code;
  if (details) err.details = details;
  return err;
}

function httpsGetJson(url, { timeoutMs }) {
  debugLog("[FxClient::httpsGetJson]");
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      let receivedBytes = 0;
      /** @type {Buffer[]} */
      const chunks = [];

      res.on("data", (chunk) => {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_RESPONSE_BYTES) {
          req.destroy(
            toErrorWithCode("RESPONSE_TOO_LARGE", "Upstream response too large", {
              maxBytes: MAX_RESPONSE_BYTES,
            })
          );
          return;
        }
        chunks.push(chunk);
      });

      res.on("end", () => {
        const bodyText = Buffer.concat(chunks).toString("utf8");
        const statusCode = res.statusCode || 0;
        if (statusCode < 200 || statusCode >= 300) {
          reject(
            toErrorWithCode("UPSTREAM_HTTP_ERROR", "Upstream HTTP error", {
              statusCode,
              body: bodyText.slice(0, 500),
            })
          );
          return;
        }

        try {
          resolve(JSON.parse(bodyText));
        } catch (err) {
          reject(
            toErrorWithCode("UPSTREAM_INVALID_JSON", "Upstream returned invalid JSON", {
              body: bodyText.slice(0, 500),
            })
          );
        }
      });
    });

    req.on("error", (err) => {
      reject(err);
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(toErrorWithCode("UPSTREAM_TIMEOUT", "Upstream request timed out"));
    });
  });
}

async function fetchJsonWithRetry(url, { maxAttempts, timeoutMs }) {
  debugLog("[FxClient::fetchJsonWithRetry]");
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await httpsGetJson(url, { timeoutMs });
    } catch (err) {
      lastErr = err;
      const statusCode = err && typeof err === "object" ? err.details && err.details.statusCode : null;

      const retryable =
        isRetryableStatus(statusCode) ||
        (err &&
          typeof err === "object" &&
          (err.code === "ECONNRESET" ||
            err.code === "ETIMEDOUT" ||
            err.code === "ECONNREFUSED" ||
            err.code === "ENOTFOUND" ||
            err.code === "EAI_AGAIN" ||
            err.code === "UPSTREAM_TIMEOUT"));

      if (!retryable || attempt === maxAttempts) break;

      await sleepMs(200 * attempt);
    }
  }

  throw lastErr || new Error("Failed to fetch upstream JSON");
}

function getCacheKey(url) {
  debugLog("[FxClient::getCacheKey]");
  return url;
}

function getCachedResponse(url) {
  debugLog("[FxClient::getCachedResponse]");
  const key = getCacheKey(url);
  const cached = responseCache.get(key);
  if (!cached) return null;
  if (Date.now() >= cached.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return cached.value;
}

function setCachedResponse(url, value, ttlMs) {
  debugLog("[FxClient::setCachedResponse]");
  const key = getCacheKey(url);
  responseCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function loadFallbackPayload() {
  debugLog("[FxClient::loadFallbackPayload]");
  if (fallbackPayloadCache) return fallbackPayloadCache;

  const fallbackPath = path.join(__dirname, "data", "sample_fx.json");
  const raw = fs.readFileSync(fallbackPath, "utf8");
  fallbackPayloadCache = JSON.parse(raw);
  return fallbackPayloadCache;
}

function normalizePayloadToSeries(payload, { start, end, to }) {
  debugLog("[FxClient::normalizePayloadToSeries]");
  if (!payload || typeof payload !== "object") {
    throw toErrorWithCode("INVALID_PAYLOAD", "FX payload is not an object");
  }

  const rates = payload.rates;
  if (!rates || typeof rates !== "object") {
    throw toErrorWithCode("INVALID_PAYLOAD", "FX payload missing rates");
  }

  /** @type {{date: string, rate: number}[]} */
  const series = [];
  for (const date of Object.keys(rates)) {
    if (date < start || date > end) continue;
    const perDay = rates[date];
    const rate = perDay && typeof perDay === "object" ? perDay[to] : undefined;
    if (typeof rate !== "number" || !Number.isFinite(rate)) continue;
    series.push({ date, rate });
  }

  series.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return series;
}

async function getFxSeries({ start, end, from = DEFAULT_FROM, to = DEFAULT_TO }) {
  debugLog("[FxClient::getFxSeries]");
  const url = buildFrankfurterRangeUrl({ start, end, from, to });

  const cached = getCachedResponse(url);
  if (cached) {
    const series = normalizePayloadToSeries(cached, { start, end, to });
    return { series, source: "api_cache" };
  }

  try {
    const payload = await fetchJsonWithRetry(url, {
      maxAttempts: MAX_ATTEMPTS,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    setCachedResponse(url, payload, CACHE_TTL_MS);

    const series = normalizePayloadToSeries(payload, { start, end, to });
    if (series.length === 0) {
      throw toErrorWithCode("NO_DATA", "Upstream returned no usable FX rates");
    }
    return { series, source: "api" };
  } catch (err) {
    debugLog("[FxClient::getFxSeries] upstream failed, falling back");
    const fallbackPayload = loadFallbackPayload();
    const series = normalizePayloadToSeries(fallbackPayload, { start, end, to });
    if (series.length === 0) {
      throw toErrorWithCode(
        "NO_DATA",
        "No usable FX rates available (upstream failed and fallback data did not cover the range)"
      );
    }
    return { series, source: "fallback" };
  }
}

module.exports = {
  getFxSeries,
};
