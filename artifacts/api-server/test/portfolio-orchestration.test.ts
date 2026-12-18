import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { ComputedScore } from "../src/lib/quant/engine";
import {
  analyzePortfolio,
  type PortfolioDataProvider,
} from "../src/lib/quant/portfolio";
import type { StockProfile } from "../src/lib/quant/provider";
import type { WatchlistEntryLike } from "../src/lib/quant/portfolioRules";

const FIXED_TIME = new Date("2026-12-14T00:00:00.000Z");

function fakeScore(
  ticker: string,
  adjustedScore: number,
  overrides: Partial<ComputedScore> = {},
): ComputedScore {
  return {
    ticker,
    scoringModelVersion: "test-model-1",
    benchmarkVersion: "test-benchmark-1",
    benchmarkSource: "sector",
    overallScore: adjustedScore,
    recommendation: "neutral",
    confidence: 80,
    confidenceLevel: "high",
    confidenceBreakdown: {
      dataCoverage: 0.8,
      metricDiversity: 0.8,
      dataQuality: 0.8,
      benchmarkQuality: 0.85,
      historyQuality: 1,
    },
    scoreRange: { low: adjustedScore - 5, high: adjustedScore + 5 },
    adjustedScore,
    dataCoverage: 0.8,
    fairValueEstimate: null,
    categoryScores: {
      valuation: adjustedScore,
      financialHealth: adjustedScore,
      profitability: adjustedScore,
      growth: adjustedScore,
      risk: adjustedScore,
      momentum: adjustedScore,
    },
    categories: [],
    topFactors: [],
    riskFlags: [],
    explanation: { reasons: [], risks: [] },
    dcfAssumptions: {
      discountRate: 0.12,
      discountRateType: "cost_of_equity",
      terminalGrowthRate: 0.045,
      projectionYears: 10,
      riskFreeRate: 0.065,
      equityRiskPremium: 0.055,
      beta: 1,
      initialGrowthRate: null,
      terminalYearGrowthRate: 0.045,
    },
    computedAt: FIXED_TIME,
    ...overrides,
  } as ComputedScore;
}

function fakeProfile(
  ticker: string,
  price: number,
  sector: string | null = "Energy",
): StockProfile {
  return {
    ticker,
    companyName: ticker,
    sector,
    industry: null,
    marketCap: null,
    currency: "INR",
    price,
    changePercent: null,
  };
}

interface FakeSpec {
  profiles: Record<string, StockProfile>;
  scores: Record<string, ComputedScore>;
  watchlist: WatchlistEntryLike[];
  calls?: { getScore: string[]; getProfile: string[] };
}

function fakeProvider(spec: FakeSpec): PortfolioDataProvider {
  return {
    async getProfile(ticker) {
      spec.calls?.getProfile.push(ticker.toUpperCase());
      return spec.profiles[ticker.toUpperCase()] ?? null;
    },
    async getScore(ticker) {
      spec.calls?.getScore.push(ticker.toUpperCase());
      const score = spec.scores[ticker.toUpperCase()];
      if (!score) throw new Error(`no fake score for ${ticker}`);
      return score;
    },
    async searchTickers() {
      return [];
    },
    getWatchlist() {
      return spec.watchlist;
    },
    getWatchlistEntry(ticker) {
      return spec.watchlist.find(
        (entry) => entry.ticker.toUpperCase() === ticker.toUpperCase(),
      );
    },
  };
}

describe("portfolio orchestration (mocked provider)", () => {
  it("skips new-candidate scoring at zero spendable capacity but keeps holds/top-ups", async () => {
    const calls = { getScore: [] as string[], getProfile: [] as string[] };
    const provider = fakeProvider({
      profiles: {
        "COAL.NS": fakeProfile("COAL.NS", 100, "Utilities"),
        "DMART.NS": fakeProfile("DMART.NS", 1000, "Consumer Cyclical"),
        "BIG.NS": fakeProfile("BIG.NS", 100, "Industrials"),
      },
      scores: {
        "COAL.NS": fakeScore("COAL.NS", 80),
        "DMART.NS": fakeScore("DMART.NS", 36),
        "BIG.NS": fakeScore("BIG.NS", 50),
      },
      watchlist: [
        { ticker: "COAL.NS", sector: "Energy" },
        { ticker: "BIG.NS", sector: "Industrials" },
        { ticker: "NEW1.NS", sector: "Technology" },
        { ticker: "NEW2.NS", sector: "Technology" },
      ],
      calls,
    });

    const result = await analyzePortfolio({
      market: "india",
      currency: "INR",
      riskProfile: "growth",
      freshCashBudgetMinor: 0,
      saleProceedsPolicy: "fresh_cash_only",
      holdings: [
        { ticker: "COAL.NS", quantity: 10, avgCost: 90, sector: "Utilities" },
        { ticker: "DMART.NS", quantity: 1, avgCost: 1100 },
        // Diversifies the book so COAL is a plain hold, not a trim case.
        { ticker: "BIG.NS", quantity: 1000, avgCost: 95 },
      ],
      dataProvider: provider,
    });

    assert.equal(result.rulesVersion, "portfolio-rules-v10");
    assert.equal(
      calls.getScore.some((t) => t.startsWith("NEW")),
      false,
    );
    assert.equal(
      calls.getProfile.some((t) => t.startsWith("NEW")),
      false,
    );
    assert.ok(
      result.warnings.some((w) =>
        w.includes("not scored because spendable purchase capacity is ₹0"),
      ),
    );
    assert.ok(result.warnings.some((w) => w.includes("eligible new names")));
    const coalHold = result.actions.find(
      (a) => a.ticker === "COAL.NS" && a.side === "hold",
    );
    assert.ok(coalHold);
    assert.equal(coalHold?.sector, "Energy");
    assert.equal(coalHold?.sectorSource, "watchlist");
    assert.equal(coalHold?.sectorConflict, true);
    assert.equal(coalHold?.benchmarkVersion, "test-benchmark-1");
    assert.equal(coalHold?.scoreComputedAt, FIXED_TIME.toISOString());
  });

  it("rejects token buys and keeps every emitted buy at 2+ shares", async () => {
    const provider = fakeProvider({
      profiles: {
        "HOLD.NS": fakeProfile("HOLD.NS", 100, "Industrials"),
        "BIG.NS": fakeProfile("BIG.NS", 100, "Industrials"),
        "EXPENSIVE.NS": fakeProfile("EXPENSIVE.NS", 5491, "Technology"),
        "TECH1.NS": fakeProfile("TECH1.NS", 100, "Technology"),
        "FIN1.NS": fakeProfile("FIN1.NS", 100, "Financial Services"),
      },
      scores: {
        "HOLD.NS": fakeScore("HOLD.NS", 60),
        "BIG.NS": fakeScore("BIG.NS", 50),
        "EXPENSIVE.NS": fakeScore("EXPENSIVE.NS", 71),
        "TECH1.NS": fakeScore("TECH1.NS", 70),
        "FIN1.NS": fakeScore("FIN1.NS", 68),
      },
      watchlist: [
        { ticker: "HOLD.NS", sector: "Industrials" },
        { ticker: "BIG.NS", sector: "Industrials" },
        { ticker: "EXPENSIVE.NS", sector: "Technology" },
        { ticker: "TECH1.NS", sector: "Technology" },
        { ticker: "FIN1.NS", sector: "Financial Services" },
      ],
    });

    const result = await analyzePortfolio({
      market: "india",
      currency: "INR",
      riskProfile: "growth",
      // ₹8,000 fresh: EXPENSIVE (₹5,491) sizes to exactly 1 share at the
      // head of the queue -> token-buy guard must skip it with a warning.
      freshCashBudgetMinor: 800_000,
      saleProceedsPolicy: "fresh_cash_only",
      holdings: [
        { ticker: "HOLD.NS", quantity: 100, avgCost: 100 },
        // Large neutral book so HOLD is not a concentration-trim case and
        // proceeds do not mask the token-buy path.
        { ticker: "BIG.NS", quantity: 2000, avgCost: 100 },
      ],
      dataProvider: provider,
    });

    const buys = result.actions.filter((a) => a.side === "buy");
    assert.equal(
      buys.some((a) => a.ticker === "EXPENSIVE.NS"),
      false,
    );
    assert.ok(buys.every((a) => a.quantity >= 2));
    assert.ok(
      result.warnings.some((w) =>
        w.includes("skipped as single-share token trades"),
      ),
    );
    assert.ok(result.warnings.some((w) => w.includes("eligible new names")));
  });

  it("marks missing-price/missing-score holdings partial and still analyses the rest", async () => {
    const provider = fakeProvider({
      profiles: {
        "OK.NS": fakeProfile("OK.NS", 100, "Energy"),
        "NOPRICE.NS": fakeProfile("NOPRICE.NS", 0, "Energy"),
        "NOSCORE.NS": fakeProfile("NOSCORE.NS", 100, "Energy"),
      },
      scores: { "OK.NS": fakeScore("OK.NS", 80) },
      watchlist: [{ ticker: "OK.NS", sector: "Energy" }],
    });

    const result = await analyzePortfolio({
      market: "india",
      currency: "INR",
      riskProfile: "balanced",
      freshCashBudgetMinor: 0,
      saleProceedsPolicy: "fresh_cash_only",
      holdings: [
        { ticker: "OK.NS", quantity: 10, avgCost: 90 },
        { ticker: "NOPRICE.NS", quantity: 10, avgCost: 90 },
        { ticker: "NOSCORE.NS", quantity: 10, avgCost: 90 },
      ],
      dataProvider: provider,
    });

    assert.equal(result.status, "partial");
    assert.ok(
      result.excludedHoldings.some(
        (e) => e.ticker === "NOPRICE.NS" && e.reason === "missing_price",
      ),
    );
    assert.ok(
      result.excludedHoldings.some(
        (e) => e.ticker === "NOSCORE.NS" && e.reason === "missing_score",
      ),
    );
    assert.ok(result.actions.some((a) => a.ticker === "OK.NS"));
    assert.ok(result.analysisFingerprint.length > 0);
  });
});
