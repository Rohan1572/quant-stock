import { Router, type IRouter } from "express";
import {
  SearchStocksQueryParams,
  SearchStocksResponse,
  GetStockProfileParams,
  GetStockProfileResponse,
  GetStockScoreSummaryParams,
  GetStockScoreSummaryResponse,
  GetStockScoreDetailsParams,
  GetStockScoreDetailsResponse,
  GetStockPriceHistoryParams,
  GetStockPriceHistoryResponse,
} from "@workspace/api-zod";
import {
  getScore,
  getProfile,
  searchTickers,
  getHistory,
  TickerNotFoundError,
} from "../lib/quant/engine";
import { marketFromValue } from "../lib/quant/market";
import { logger } from "../lib/logger";

const router: IRouter = Router();

router.get("/stocks/search", async (req, res): Promise<void> => {
  const parsed = SearchStocksQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  try {
    const results = await searchTickers(parsed.data.q, parsed.data.market);
    // Yahoo payloads occasionally miss fields the schema requires; an
    // unvalidated hit is worse than none, so drop invalid entries.
    const valid = results.flatMap((result) => {
      const parsedResult = SearchStocksResponse.element.safeParse(result);
      return parsedResult.success ? [parsedResult.data] : [];
    });
    res.json(valid);
  } catch (err) {
    // Search is best-effort (the upload flow treats [] as "not found"):
    // never let a Yahoo hiccup surface as FUNCTION_INVOCATION_FAILED.
    logger.error({ err, q: parsed.data.q }, "Yahoo Finance search failed");
    res.json([]);
  }
});

router.get("/stocks/:ticker", async (req, res): Promise<void> => {
  const params = GetStockProfileParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const market = marketFromValue(req.get("X-Market"));
  if (!market) {
    res.status(400).json({ error: "market must be 'india' or 'us'" });
    return;
  }

  const profile = await getProfile(params.data.ticker, market);
  if (!profile) {
    res.status(404).json({ error: `Ticker not found: ${params.data.ticker}` });
    return;
  }

  res.json(
    GetStockProfileResponse.parse({
      ...profile,
      lastUpdated: new Date().toISOString(),
    }),
  );
});

router.get("/stocks/:ticker/score", async (req, res): Promise<void> => {
  const params = GetStockScoreSummaryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  try {
    const market = marketFromValue(req.get("X-Market"));
    if (!market) {
      res.status(400).json({ error: "market must be 'india' or 'us'" });
      return;
    }
    const score = await getScore(params.data.ticker, market);
    res.json(
      GetStockScoreSummaryResponse.parse({
        ticker: score.ticker,
        scoringModelVersion: score.scoringModelVersion,
        benchmarkVersion: score.benchmarkVersion,
        benchmarkSource: score.benchmarkSource,
        overallScore: score.overallScore,
        recommendation: score.recommendation,
        confidence: score.confidence,
        confidenceLevel: score.confidenceLevel,
        confidenceBreakdown: score.confidenceBreakdown,
        scoreRange: score.scoreRange,
        adjustedScore: score.adjustedScore,
        dataCoverage: score.dataCoverage,
        fairValueEstimate: score.fairValueEstimate,
        categoryScores: score.categoryScores,
        topFactors: score.topFactors,
        riskFlags: score.riskFlags,
        explanation: score.explanation,
        computedAt: score.computedAt.toISOString(),
      }),
    );
  } catch (err) {
    if (err instanceof TickerNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    throw err;
  }
});

router.get("/stocks/:ticker/score/details", async (req, res): Promise<void> => {
  const params = GetStockScoreDetailsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  try {
    const market = marketFromValue(req.get("X-Market"));
    if (!market) {
      res.status(400).json({ error: "market must be 'india' or 'us'" });
      return;
    }
    const score = await getScore(params.data.ticker, market);
    res.json(
      GetStockScoreDetailsResponse.parse({
        ticker: score.ticker,
        scoringModelVersion: score.scoringModelVersion,
        benchmarkVersion: score.benchmarkVersion,
        benchmarkSource: score.benchmarkSource,
        overallScore: score.overallScore,
        recommendation: score.recommendation,
        confidence: score.confidence,
        confidenceLevel: score.confidenceLevel,
        confidenceBreakdown: score.confidenceBreakdown,
        scoreRange: score.scoreRange,
        adjustedScore: score.adjustedScore,
        dataCoverage: score.dataCoverage,
        fairValueEstimate: score.fairValueEstimate,
        categoryScores: score.categoryScores,
        categories: score.categories,
        topFactors: score.topFactors,
        riskFlags: score.riskFlags,
        explanation: score.explanation,
        dcfAssumptions: score.dcfAssumptions,
        computedAt: score.computedAt.toISOString(),
      }),
    );
  } catch (err) {
    if (err instanceof TickerNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    throw err;
  }
});

router.get(
  "/stocks/:ticker/history/:range",
  async (req, res): Promise<void> => {
    const params = GetStockPriceHistoryParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const market = marketFromValue(req.get("X-Market"));
    if (!market) {
      res.status(400).json({ error: "market must be 'india' or 'us'" });
      return;
    }
    const points = await getHistory(
      params.data.ticker,
      params.data.range,
      market,
    );
    if (points.length === 0) {
      res
        .status(404)
        .json({ error: `No price history for ${params.data.ticker}` });
      return;
    }

    res.json(
      GetStockPriceHistoryResponse.parse({
        ticker: params.data.ticker.toUpperCase(),
        range: params.data.range,
        points,
      }),
    );
  },
);

export default router;
