"use strict";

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

function safePercentChange(newValue, oldValue) {
  debugLog("[Metrics::safePercentChange]");
  if (typeof newValue !== "number" || !Number.isFinite(newValue)) return null;
  if (typeof oldValue !== "number" || !Number.isFinite(oldValue)) return null;
  if (oldValue === 0) return null;
  return ((newValue - oldValue) / oldValue) * 100;
}

function safeMean(values) {
  debugLog("[Metrics::safeMean]");
  if (!Array.isArray(values) || values.length === 0) return null;
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    sum += v;
    count += 1;
  }
  if (count === 0) return null;
  return sum / count;
}

function computeSummary(series) {
  debugLog("[Metrics::computeSummary]");
  if (!Array.isArray(series) || series.length === 0) {
    return {
      start_rate: null,
      end_rate: null,
      total_pct_change: null,
      mean_rate: null,
      absolute_change: null,
    };
  }

  const startRate = series[0].rate;
  const endRate = series[series.length - 1].rate;
  const meanRate = safeMean(series.map((p) => p.rate));

  const totalPctChange = safePercentChange(endRate, startRate);
  const absoluteChange =
    typeof startRate === "number" &&
    Number.isFinite(startRate) &&
    typeof endRate === "number" &&
    Number.isFinite(endRate)
      ? endRate - startRate
      : null;

  return {
    start_rate: startRate ?? null,
    end_rate: endRate ?? null,
    total_pct_change: totalPctChange,
    mean_rate: meanRate,
    absolute_change: absoluteChange,
  };
}

function computeTrend(totalPctChange) {
  debugLog("[Metrics::computeTrend]");
  if (typeof totalPctChange !== "number" || !Number.isFinite(totalPctChange)) return "unknown";
  if (totalPctChange > 0) return "up";
  if (totalPctChange < 0) return "down";
  return "flat";
}

function computeDailyBreakdown(series) {
  debugLog("[Metrics::computeDailyBreakdown]");
  if (!Array.isArray(series) || series.length === 0) return [];

  /** @type {{date: string, rate: number, pct_change: (number|null)}[]} */
  const out = [];
  for (let i = 0; i < series.length; i += 1) {
    const cur = series[i];
    const prev = i > 0 ? series[i - 1] : null;

    out.push({
      date: cur.date,
      rate: cur.rate,
      pct_change: prev ? safePercentChange(cur.rate, prev.rate) : null,
    });
  }
  return out;
}

module.exports = {
  computeDailyBreakdown,
  computeSummary,
  computeTrend,
  safePercentChange,
};
