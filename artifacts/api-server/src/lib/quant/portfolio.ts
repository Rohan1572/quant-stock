import { getProfile, getScore, searchTickers } from "./engine";
import { getWatchlist } from "./watchlists";
import type { Market } from "./market";
import {
  PORTFOLIO_PROFILES,
  tickerResolutionCandidates,
  type RiskProfile,
  type SalePolicy,
  type TickerSearchCandidate,
} from "./portfolioRules";
export type { RiskProfile, SalePolicy } from "./portfolioRules";

export interface PortfolioHoldingInput {
  ticker: string;
  exchange?: string | null;
  quantity: number;
  avgCost: number;
  sector?: string | null;
  /** Import-file identifier; searched on Yahoo when the stored ticker returns no price. */
  isin?: string | null;
  /** Company name from the import file (display/metadata only). */
  sourceName?: string | null;
}

interface PortfolioAction {
  ticker: string;
  side: "sell" | "buy" | "hold";
  quantity: number;
  estimatedValue: number;
  currentWeight: number;
  targetWeight: number;
  reasonCodes: string[];
  rationale: string;
}

export type PortfolioAnalysisStatus = "complete" | "partial" | "blocked";

export type ExcludedHoldingReason =
  "missing_price" | "missing_score" | "candidate_data_unavailable";

export interface ExcludedHolding {
  ticker: string;
  reason: ExcludedHoldingReason;
}

export interface PortfolioAnalysis {
  status: PortfolioAnalysisStatus;
  /** @deprecated Use excludedHoldings; kept for backward compatibility. */
  blockedHoldings: string[];
  excludedHoldings: ExcludedHolding[];
  rulesVersion: "portfolio-rules-v1";
  analysisFingerprint: string;
  riskProfile: RiskProfile;
  market: Market;
  currency: "INR" | "USD";
  openingValue: number;
  freshCashBudget: number;
  modeledSaleProceeds: number;
  purchaseCapacity: number;
  proposedFreshPurchases: number;
  proposedProceedsPurchases: number;
  remainingCash: number;
  actions: PortfolioAction[];
  warnings: string[];
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

async function batch<T, R>(
  items: T[],
  batchSize: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const chunks = Array.from(
    { length: Math.ceil(items.length / batchSize) },
    (_, chunkIndex) =>
      items.slice(chunkIndex * batchSize, (chunkIndex + 1) * batchSize),
  );
  const batches = await chunks.reduce(
    (previous, chunk) =>
      previous.then(async (results) =>
        results.concat(await Promise.all(chunk.map(task))),
      ),
    Promise.resolve([] as R[]),
  );
  return batches;
}

type HoldingProfile = Awaited<ReturnType<typeof getProfile>>;

/**
 * Search Yahoo by the holding's ISIN (Yahoo resolves the identifier itself)
 * to find the symbol for a stored ticker that returned no usable price.
 */
async function searchHoldingCandidates(
  holding: PortfolioHoldingInput,
  market: Market,
): Promise<TickerSearchCandidate[]> {
  const candidates: TickerSearchCandidate[] = [];
  const isin = holding.isin?.trim().toUpperCase();
  if (!isin || isin.startsWith("INF")) return candidates;
  try {
    for (const hit of await searchTickers(isin, market)) {
      candidates.push({
        ticker: hit.ticker.toUpperCase(),
        companyName: hit.companyName,
        viaIsin: true,
      });
    }
  } catch {
    // Fall through to correction candidates.
  }
  return candidates;
}

async function firstPricedCandidate(
  candidates: string[],
  market: Market,
): Promise<{ resolvedTicker: string; profileData: HoldingProfile } | null> {
  for (const candidate of candidates) {
    try {
      const candidateProfile = await getProfile(candidate, market);
      if (candidateProfile?.price && candidateProfile.price > 0) {
        return { resolvedTicker: candidate, profileData: candidateProfile };
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

async function resolveHoldingProfile(
  holding: PortfolioHoldingInput,
  market: Market,
): Promise<{ resolvedTicker: string; profileData: HoldingProfile }> {
  let profileData: HoldingProfile;
  try {
    profileData = await getProfile(holding.ticker, market);
  } catch {
    profileData = null;
  }
  if (profileData?.price && profileData.price > 0) {
    return { resolvedTicker: holding.ticker.toUpperCase(), profileData };
  }
  const candidates = tickerResolutionCandidates({
    ticker: holding.ticker,
    isin: holding.isin,
    searchCandidates: await searchHoldingCandidates(holding, market),
  });
  const resolved = await firstPricedCandidate(candidates, market);
  return resolved ?? { resolvedTicker: holding.ticker, profileData };
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- Explicit orchestration over the sell, concentration, ranking, and buy phases.
export async function analyzePortfolio(input: {
  market: Market;
  currency: "INR" | "USD";
  riskProfile: RiskProfile;
  freshCashBudgetMinor: number;
  saleProceedsPolicy: SalePolicy;
  holdings: PortfolioHoldingInput[];
}): Promise<PortfolioAnalysis> {
  const profile = PORTFOLIO_PROFILES[input.riskProfile];
  const freshCashBudget = input.freshCashBudgetMinor / 100;
  const warnings: string[] = [];
  const actions: PortfolioAction[] = [];
  const excludedHoldings: ExcludedHolding[] = [];
  let scoredCount = 0;
  let hasCandidateGap = false;
  const positions: Array<{
    ticker: string;
    sector: string | null;
    quantity: number;
    avgCost: number;
    price: number;
    value: number;
  }> = [];

  // A stored ticker with no usable price may simply be a wrong Yahoo symbol
  // (older imports mapped a few tickers incorrectly); resolveHoldingProfile
  // re-resolves it via the import ISIN before the holding is excluded.
  const holdingProfiles = await batch(input.holdings, 5, async (holding) => {
    const { resolvedTicker, profileData } = await resolveHoldingProfile(
      holding,
      input.market,
    );
    return { holding, resolvedTicker, profileData };
  });
  for (const { holding, resolvedTicker, profileData } of holdingProfiles) {
    const price = profileData?.price;
    if (!price || price <= 0) {
      warnings.push(
        `${holding.ticker}: stale or missing price; quantity actions blocked`,
      );
      excludedHoldings.push({
        ticker: holding.ticker,
        reason: "missing_price",
      });
      continue;
    }
    if (resolvedTicker !== holding.ticker.toUpperCase()) {
      warnings.push(
        `${holding.ticker} resolved to ${resolvedTicker} on Yahoo Finance (stored ticker had no price data); verify the holding ticker.`,
      );
    }
    positions.push({
      ticker: resolvedTicker,
      sector: holding.sector ?? profileData.sector,
      quantity: holding.quantity,
      avgCost: holding.avgCost,
      price,
      value: holding.quantity * price,
    });
  }

  // openingValue is declared below, after scoring determines the analysable book.
  let saleProceeds = 0;

  const positionScores = await batch(positions, 5, async (position) => {
    try {
      return {
        position,
        score: await getScore(position.ticker, input.market),
      };
    } catch {
      return { position, score: null };
    }
  });
  // Excluded (unscored/unpriced) tickers must not inflate weights, targets,
  // or sector exposure of the remaining book.
  const scoredPositions = positions.filter((p) =>
    positionScores.some((s) => s.score && s.position.ticker === p.ticker),
  );
  const openingValue = roundMoney(
    scoredPositions.reduce((sum, p) => sum + p.value, 0) + freshCashBudget,
  );

  for (const { position, score } of positionScores) {
    if (!score) {
      warnings.push(
        `${position.ticker}: score unavailable; no sell recommendation`,
      );
      excludedHoldings.push({
        ticker: position.ticker,
        reason: "missing_score",
      });
      continue;
    }
    scoredCount += 1;

    const weight = openingValue > 0 ? (position.value / openingValue) * 100 : 0;
    const targetWeight = Math.min(profile.maxPosition, weight);

    if (
      score.adjustedScore < 30 &&
      score.confidence >= 60 &&
      score.dataCoverage >= 0.7
    ) {
      const quantity = Math.floor(position.quantity);
      actions.push({
        ticker: position.ticker,
        side: "sell",
        quantity,
        estimatedValue: roundMoney(quantity * position.price),
        currentWeight: roundMoney(weight),
        targetWeight: 0,
        reasonCodes: ["POOR_FUNDAMENTALS_CONFIRMED"],
        rationale:
          "Poor adjusted score with sufficient confidence and coverage; full exit modeled.",
      });
      saleProceeds += quantity * position.price;
      continue;
    }

    if (weight > profile.maxPosition + 10) {
      const targetValue = (profile.maxPosition / 100) * openingValue;
      const quantity = Math.min(
        position.quantity,
        Math.max(
          0,
          Math.floor((position.value - targetValue) / position.price),
        ),
      );
      if (quantity > 0) {
        actions.push({
          ticker: position.ticker,
          side: "sell",
          quantity,
          estimatedValue: roundMoney(quantity * position.price),
          currentWeight: roundMoney(weight),
          targetWeight: profile.maxPosition,
          reasonCodes: ["SEVERE_CONCENTRATION"],
          rationale: "Position exceeds severe concentration threshold.",
        });
        saleProceeds += quantity * position.price;
      }
      continue;
    }

    const deviation = weight - targetWeight;
    if (deviation > profile.band) {
      const excessValue = ((deviation - profile.band) / 100) * openingValue;
      const quantity = Math.min(
        position.quantity,
        Math.max(0, Math.floor(excessValue / position.price)),
      );
      if (quantity > 0) {
        actions.push({
          ticker: position.ticker,
          side: "sell",
          quantity,
          estimatedValue: roundMoney(quantity * position.price),
          currentWeight: roundMoney(weight),
          targetWeight: roundMoney(targetWeight),
          reasonCodes: ["OVERWEIGHT_NO_TRADE_BAND"],
          rationale: "Position is outside the profile no-trade band.",
        });
        saleProceeds += quantity * position.price;
      } else {
        actions.push({
          ticker: position.ticker,
          side: "hold",
          quantity: 0,
          estimatedValue: 0,
          currentWeight: roundMoney(weight),
          targetWeight: roundMoney(targetWeight),
          reasonCodes: ["NO_TRADE_THRESHOLD"],
          rationale: "Whole-share rounding leaves no actionable trim.",
        });
      }
    }
  }

  saleProceeds = roundMoney(saleProceeds);
  const proceedsUsable =
    input.saleProceedsPolicy === "sale_proceeds_extra" ? saleProceeds : 0;
  const purchaseCapacity = roundMoney(
    freshCashBudget + Math.max(proceedsUsable, 0),
  );
  const cashFloor = Math.max(
    (profile.cashFloor / 100) * openingValue,
    freshCashBudget * 0.05,
  );
  const spendableFresh = Math.max(
    0,
    Math.min(freshCashBudget * 0.95, freshCashBudget - cashFloor),
  );
  const spendableProceeds = Math.max(0, proceedsUsable * 0.95);

  let allocated = 0;
  const watchlist = getWatchlist(input.market).slice(0, 100);
  const existingTickers = new Set(positions.map((p) => p.ticker));
  const ranked: Array<{
    ticker: string;
    price: number;
    sector: string | null;
    score: number;
    confidence: number;
  }> = [];

  const candidateResults = await batch(
    watchlist
      .filter((entry) => !existingTickers.has(entry.ticker))
      .slice(0, 25),
    5,
    async (entry) => {
      try {
        const [score, profileData] = await Promise.all([
          getScore(entry.ticker, input.market),
          getProfile(entry.ticker, input.market),
        ]);
        if (
          !profileData?.price ||
          profileData.price <= 0 ||
          score.confidence < 50 ||
          score.dataCoverage < 0.5
        )
          return null;
        return {
          ticker: entry.ticker,
          price: profileData.price,
          sector: profileData.sector,
          score: score.adjustedScore,
          confidence: score.confidence,
        };
      } catch {
        return { unavailableTicker: entry.ticker };
      }
    },
  );
  for (const candidate of candidateResults) {
    if (!candidate) continue;
    if ("unavailableTicker" in candidate) {
      const unavailableTicker: string = candidate.unavailableTicker ?? "";
      warnings.push(`${unavailableTicker}: candidate data unavailable`);
      excludedHoldings.push({
        ticker: unavailableTicker,
        reason: "candidate_data_unavailable",
      });
      hasCandidateGap = true;
      continue;
    }
    ranked.push(candidate);
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.confidence - a.confidence ||
      a.ticker.localeCompare(b.ticker),
  );

  const sectorWeights = new Map<string, number>();
  for (const position of scoredPositions) {
    sectorWeights.set(
      position.sector ?? "Unknown",
      (sectorWeights.get(position.sector ?? "Unknown") ?? 0) + position.value,
    );
  }

  const targetCount = Math.min(
    profile.midpoint,
    ranked.length + scoredPositions.length,
  );
  for (const candidate of ranked) {
    if (actions.filter((a) => a.side === "buy").length >= targetCount) break;
    const maxGrossTurnover = (profile.maxTurnover / 100) * openingValue;
    if (saleProceeds + allocated >= maxGrossTurnover) {
      warnings.push(
        "Profile gross-turnover limit reached; further buys remain unavailable.",
      );
      break;
    }
    const sector = candidate.sector ?? "Unknown";
    const sectorValue = sectorWeights.get(sector) ?? 0;
    const sectorWeight =
      ((sectorValue + allocated) /
        (openingValue + saleProceeds + freshCashBudget)) *
      100;
    if (sectorWeight >= profile.maxSector) continue;

    const available = spendableFresh - allocated;
    const proceedsAvailable = Math.max(0, spendableProceeds - allocated);
    const affordable = available + proceedsAvailable;
    const quantity = Math.floor(affordable / candidate.price);
    if (quantity <= 0) continue;
    const value = quantity * candidate.price;
    if (value > affordable) continue;
    if (value < profile.minTradeNotional) continue;
    allocated += value;

    actions.push({
      ticker: candidate.ticker,
      side: "buy",
      quantity,
      estimatedValue: roundMoney(value),
      currentWeight: 0,
      targetWeight: roundMoney(
        Math.min(
          profile.maxPosition,
          (value / (openingValue + purchaseCapacity)) * 100,
        ),
      ),
      reasonCodes: ["UNDERWEIGHT_CANDIDATE", "DETERMINISTIC_SCORE_RANK"],
      rationale: "Eligible candidate ranked by adjusted score and confidence.",
    });
  }

  // Never block a usable book over a few bad tickers: recommendations are
  // generated from scored positions only, exclusions are reported with
  // reasons, and only a book with nothing analysable is blocked.
  const dedupedExcluded = [
    ...new Map(excludedHoldings.map((e) => [e.ticker, e])).values(),
  ];
  const holdingExclusions = dedupedExcluded.filter(
    (e) => e.reason !== "candidate_data_unavailable",
  );
  let status: PortfolioAnalysisStatus = "complete";
  if (holdingExclusions.length > 0 || hasCandidateGap) status = "partial";
  if (scoredCount === 0 && actions.length === 0) status = "blocked";
  if (status === "blocked") {
    warnings.push(
      `Complete portfolio analysis blocked: no held ticker had usable price and score data; ${dedupedExcluded.length} position(s) excluded (see excludedHoldings).`,
    );
  } else if (status === "partial") {
    warnings.push(
      "Partial preview: recommendations are based on the analysable holdings only and are provisional; excluded positions are listed in excludedHoldings with reasons.",
    );
  }

  const freshUsed = Math.min(allocated, spendableFresh);
  const proceedsUsed = Math.max(0, allocated - freshUsed);
  warnings.push(
    "Estimated model values exclude taxes, fees, spread, slippage, settlement, and real-time liquidity.",
  );

  const fingerprintInput = [
    input.market,
    input.riskProfile,
    input.freshCashBudgetMinor,
    input.saleProceedsPolicy,
    positions.map((p) => `${p.ticker}:${p.quantity}:${p.price}`).join("|"),
  ].join(":");
  const analysisFingerprint = Buffer.from(fingerprintInput)
    .toString("base64url")
    .slice(0, 64);

  return {
    status,
    blockedHoldings: dedupedExcluded.map((e) => e.ticker),
    excludedHoldings: dedupedExcluded,
    rulesVersion: "portfolio-rules-v1",
    analysisFingerprint,
    riskProfile: input.riskProfile,
    market: input.market,
    currency: input.currency,
    openingValue: roundMoney(openingValue),
    freshCashBudget: roundMoney(freshCashBudget),
    modeledSaleProceeds: saleProceeds,
    purchaseCapacity,
    proposedFreshPurchases: roundMoney(freshUsed),
    proposedProceedsPurchases: roundMoney(proceedsUsed),
    remainingCash: roundMoney(
      freshCashBudget - freshUsed + (proceedsUsable - proceedsUsed),
    ),
    actions,
    warnings,
  };
}
