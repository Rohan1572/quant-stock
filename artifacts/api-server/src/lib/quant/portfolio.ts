import type { Market } from "./market";
import type { StockProfile } from "./provider";
import type { ComputedScore } from "./engine";
import {
  allocationRankScore,
  buyQuantity,
  classifySell,
  isBuyEligible,
  isTradableBuyQuantity,
  MAX_NEW_CANDIDATES,
  PORTFOLIO_PROFILES,
  PORTFOLIO_RULES_VERSION,
  resolvePortfolioSector,
  sectorCrowdingPenalty,
  selectNewCandidates,
  tickerResolutionCandidates,
  type PortfolioSector,
  type RiskProfile,
  type SalePolicy,
  type SectorSource,
  type TickerSearchCandidate,
  type WatchlistEntryLike,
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

/**
 * External-data seam for portfolio orchestration. Production uses Yahoo/DB
 * through the scoring engine; tests inject deterministic fakes. This keeps
 * allocation/sector/funnel logic testable without network or PostgreSQL.
 */
export interface PortfolioDataProvider {
  getProfile(ticker: string, market: Market): Promise<StockProfile | null>;
  getScore(ticker: string, market: Market): Promise<ComputedScore>;
  searchTickers(
    query: string,
    market: Market,
  ): Promise<Array<{ ticker: string; companyName: string }>>;
  getWatchlist(market: Market): WatchlistEntryLike[];
  getWatchlistEntry(
    ticker: string,
    market: Market,
  ): WatchlistEntryLike | undefined;
}

/**
 * NOTE: the production provider lives in `./portfolioProvider` (static
 * engine imports). This module deliberately has NO runtime engine/DB
 * imports so tests can inject a fake `PortfolioDataProvider` without
 * initialising Postgres/Yahoo at load time.
 */

interface PortfolioActionEvidence {
  /** Confidence-shrunk score (0-100) that drove this action's gates. */
  adjustedScore?: number;
  /** Raw model score before confidence shrinkage, 0-100. */
  overallScore?: number;
  /** Score confidence (%) behind the evidence gates. */
  confidence?: number;
  /** Importance-weighted usable-data share, 0-1. */
  dataCoverage?: number;
  /** Six category scores (0-100) behind the headline score. */
  categoryScores?: Record<
    | "valuation"
    | "financialHealth"
    | "profitability"
    | "growth"
    | "risk"
    | "momentum",
    number
  >;
  /** Indicative uncertainty band; not a calibrated confidence interval. */
  scoreRange?: { low: number; high: number };
  /** Market price used for valuation at analysis time. */
  price?: number;
  /** Holding average cost (sells/holds); null for new-name buys. */
  avgCost?: number | null;
  /** Unrealised P&L % vs average cost (sells/holds). */
  pnlPct?: number | null;
  /**
   * Unrealised P&L on the FULL holding ((price - avgCost) × held qty).
   * Context only — for a partial sale this is NOT the loss/gain that books.
   */
  pnlValue?: number | null;
  /**
   * What-if P&L that would book IF this exact sell quantity executed at the
   * modelled price ((price - avgCost) × trade qty), before charges/taxes.
   * Sells only; null/absent for buys and holds. The app never records a
   * trade — holdings change only when the user saves/edits them — so this
   * is an estimate for the recommended quantity, not a booked result.
   */
  bookedPnlValue?: number | null;
  /** Model-generated reasons/risks for the score. */
  explanation?: { reasons: string[]; risks: string[] };
  /** Model risk flags for the ticker. */
  riskFlags?: string[];
  /** Strongest positive/negative score drivers. */
  topFactors?: Array<{ factor: string; direction: string; weight: number }>;
  /** Effective canonical sector used for concentration governance. */
  sector?: PortfolioSector | null;
  /** Where the effective sector came from: watchlist, provider, import, or unknown. */
  sectorSource?: SectorSource;
  /** True when supplied sector labels conflicted after normalisation. */
  sectorConflict?: boolean;
  /** Scoring-model version that produced the score. */
  scoringModelVersion?: string;
  /** Benchmark-table version (static indicative table, not live peer medians). */
  benchmarkVersion?: string;
  /** Whether a sector benchmark or the market-default fallback was used. */
  benchmarkSource?: "sector" | "market_default";
  /** When the score was computed; lets users see evidence age. */
  scoreComputedAt?: string;
  /** Cached score was served after a transient provider failure. */
  scoreStale?: boolean;
}

interface PortfolioAction extends PortfolioActionEvidence {
  ticker: string;
  side: "sell" | "buy" | "hold";
  quantity: number;
  estimatedValue: number;
  currentWeight: number;
  targetWeight: number;
  reasonCodes: string[];
  rationale: string;
}

/**
 * Score evidence for one ticker, copied onto its action so the UI (and API
 * consumers) can show *why* — adjusted score, confidence, coverage, category
 * breakdown — instead of asking the user to trust a one-line rationale.
 * Omitted entirely for legacy rows that predate the evidence fields.
 */
function scoreEvidence(
  score: ComputedScore,
  extra: Partial<PortfolioActionEvidence> = {},
): PortfolioActionEvidence {
  return {
    adjustedScore: roundMoney(score.adjustedScore),
    overallScore: roundMoney(score.overallScore),
    confidence: roundMoney(score.confidence),
    dataCoverage: score.dataCoverage,
    categoryScores: score.categoryScores,
    scoreRange: score.scoreRange,
    explanation: score.explanation,
    riskFlags: score.riskFlags,
    topFactors: score.topFactors,
    scoringModelVersion: score.scoringModelVersion,
    benchmarkVersion: score.benchmarkVersion,
    benchmarkSource: score.benchmarkSource,
    scoreComputedAt: score.computedAt.toISOString(),
    scoreStale: score.isStale === true,
    ...extra,
  };
}

type PortfolioAnalysisStatus = "complete" | "partial" | "blocked";

type ExcludedHoldingReason =
  | "missing_price"
  | "missing_score"
  | "candidate_data_unavailable"
  | "ambiguous_resolved_ticker";

interface ExcludedHolding {
  ticker: string;
  reason: ExcludedHoldingReason;
}

export interface PortfolioAnalysis {
  status: PortfolioAnalysisStatus;
  /** @deprecated Use excludedHoldings; kept for backward compatibility. */
  blockedHoldings: string[];
  excludedHoldings: ExcludedHolding[];
  rulesVersion: typeof PORTFOLIO_RULES_VERSION;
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

/** Buy rationale text; kept out of the allocator loop (no nested ternaries). */
function buyRationale(isExisting: boolean, crowdingPenalty: number): string {
  const adjustment =
    crowdingPenalty > 0
      ? ` (sector-crowding adjustment -${crowdingPenalty.toFixed(1)} pts)`
      : "";
  return isExisting
    ? `Existing holding ranked by adjusted score${adjustment}; top up toward the profile position cap.`
    : `Eligible candidate ranked by adjusted score and confidence${adjustment}.`;
}

function recommendationPriority(action: PortfolioAction): number {
  if (action.side === "hold") return 6;
  if (action.side === "buy") return 5;
  const reason = action.reasonCodes[0];
  if (reason === "POOR_FUNDAMENTALS_CONFIRMED") return 0;
  if (
    reason === "SEVERE_CONCENTRATION" ||
    reason === "WINNER_CONCENTRATION_CAP"
  )
    return 1;
  if (
    reason === "MICRO_POSITION_EXIT" ||
    reason === "WEAK_SCORE_STAGED_EXIT" ||
    reason === "WEAK_SCORE_PROTECT_GAINS"
  )
    return 2;
  if (reason === "OVERWEIGHT_NO_TRADE_BAND") return 3;
  return 4;
}

function sortRecommendationsByPriority(
  recommendations: PortfolioAction[],
): void {
  const originalOrder = new Map(
    recommendations.map((action, index) => [action, index]),
  );
  recommendations.sort((a, b) => {
    const priorityDifference =
      recommendationPriority(a) - recommendationPriority(b);
    if (priorityDifference !== 0) return priorityDifference;

    // Keep the allocator's dynamically ranked order for buys. For sells,
    // surface the weakest evidence score first, then the largest exposure.
    if (a.side === "buy" && b.side === "buy")
      return originalOrder.get(a)! - originalOrder.get(b)!;
    return (
      (a.adjustedScore ?? Number.POSITIVE_INFINITY) -
        (b.adjustedScore ?? Number.POSITIVE_INFINITY) ||
      b.currentWeight - a.currentWeight ||
      b.estimatedValue - a.estimatedValue ||
      a.ticker.localeCompare(b.ticker)
    );
  });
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

type HoldingProfile = StockProfile | null;

/**
 * Search Yahoo by the holding's ISIN (Yahoo resolves the identifier itself)
 * to find the symbol for a stored ticker that returned no usable price.
 */
async function searchHoldingCandidates(
  holding: PortfolioHoldingInput,
  market: Market,
  provider: PortfolioDataProvider,
): Promise<TickerSearchCandidate[]> {
  const candidates: TickerSearchCandidate[] = [];
  const isin = holding.isin?.trim().toUpperCase();
  if (!isin) return candidates;
  try {
    for (const hit of await provider.searchTickers(isin, market)) {
      candidates.push({
        ticker: hit.ticker.toUpperCase(),
        companyName: hit.companyName,
        viaIsin: true,
      });
    }
  } catch {
    // Fall through to the alternate-listing probe.
  }
  return candidates;
}

async function firstPricedCandidate(
  candidates: string[],
  market: Market,
  provider: PortfolioDataProvider,
): Promise<{ resolvedTicker: string; profileData: HoldingProfile } | null> {
  for (const candidate of candidates) {
    try {
      const candidateProfile = await provider.getProfile(candidate, market);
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
  provider: PortfolioDataProvider,
): Promise<{ resolvedTicker: string; profileData: HoldingProfile }> {
  let profileData: HoldingProfile;
  try {
    profileData = await provider.getProfile(holding.ticker, market);
  } catch {
    profileData = null;
  }
  if (profileData?.price && profileData.price > 0) {
    return { resolvedTicker: holding.ticker.toUpperCase(), profileData };
  }
  const candidates = tickerResolutionCandidates({
    ticker: holding.ticker,
    isin: holding.isin,
    searchCandidates: await searchHoldingCandidates(holding, market, provider),
  });
  const resolved = await firstPricedCandidate(candidates, market, provider);
  return resolved ?? { resolvedTicker: holding.ticker, profileData };
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- Explicit orchestration over the sell via classifySell(), ranking, and buy phases.
export async function analyzePortfolio(input: {
  market: Market;
  currency: "INR" | "USD";
  riskProfile: RiskProfile;
  freshCashBudgetMinor: number;
  saleProceedsPolicy: SalePolicy;
  holdings: PortfolioHoldingInput[];
  /** Required seam: production passes `defaultPortfolioDataProvider`. */
  dataProvider: PortfolioDataProvider;
}): Promise<PortfolioAnalysis> {
  const provider = input.dataProvider;
  const profile = PORTFOLIO_PROFILES[input.riskProfile];
  const freshCashBudget = input.freshCashBudgetMinor / 100;
  const warnings: string[] = [];
  const actions: PortfolioAction[] = [];
  const excludedHoldings: ExcludedHolding[] = [];
  let scoredCount = 0;
  let hasCandidateGap = false;
  const positions: Array<{
    ticker: string;
    sector: PortfolioSector | null;
    sectorSource: SectorSource;
    sectorConflict: boolean;
    quantity: number;
    avgCost: number;
    price: number;
    value: number;
  }> = [];
  let sectorConflictCount = 0;

  // A stored ticker with no usable price may simply be a wrong Yahoo symbol
  // (older imports mapped a few tickers incorrectly); resolveHoldingProfile
  // re-resolves it via the import ISIN before the holding is excluded.
  const holdingProfiles = await batch(input.holdings, 5, async (holding) => {
    const { resolvedTicker, profileData } = await resolveHoldingProfile(
      holding,
      input.market,
      provider,
    );
    return { holding, resolvedTicker, profileData };
  });
  const resolvedHoldingSources = new Map<string, string>();
  const ambiguousResolvedTickers = new Set<string>();
  for (const { holding, resolvedTicker, profileData } of holdingProfiles) {
    const canonicalTicker = resolvedTicker.toUpperCase();
    const priorSource = resolvedHoldingSources.get(canonicalTicker);
    if (priorSource || ambiguousResolvedTickers.has(canonicalTicker)) {
      if (priorSource) {
        const duplicatePosition = positions.findIndex(
          (position) => position.ticker === canonicalTicker,
        );
        if (duplicatePosition >= 0) positions.splice(duplicatePosition, 1);
        excludedHoldings.push({
          ticker: priorSource,
          reason: "ambiguous_resolved_ticker",
        });
        resolvedHoldingSources.delete(canonicalTicker);
        ambiguousResolvedTickers.add(canonicalTicker);
      }
      excludedHoldings.push({
        ticker: holding.ticker,
        reason: "ambiguous_resolved_ticker",
      });
      warnings.push(
        `${canonicalTicker}: multiple holdings resolve to this ticker; all matching rows are excluded from sizing. Review and combine the listings in your holdings, then reassess.`,
      );
      continue;
    }
    resolvedHoldingSources.set(canonicalTicker, holding.ticker);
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
    const watchlistSector = provider.getWatchlistEntry(
      resolvedTicker,
      input.market,
    )?.sector;
    const resolvedSector = resolvePortfolioSector({
      watchlistSector,
      providerSector: profileData.sector,
      importSector: holding.sector,
    });
    if (resolvedSector.conflict) sectorConflictCount += 1;
    positions.push({
      ticker: resolvedTicker,
      sector: resolvedSector.sector,
      sectorSource: resolvedSector.source,
      sectorConflict: resolvedSector.conflict,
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
        score: await provider.getScore(position.ticker, input.market),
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
  // Sell weights use the analysable book only (fresh cash must not shrink a
  // concentration signal); buy targets keep the projected base below.
  const bookValue = roundMoney(
    scoredPositions.reduce((sum, p) => sum + p.value, 0),
  );

  const pushSell = (
    position: (typeof positions)[number],
    weight: number,
    quantity: number,
    reasonCode: string,
    rationale: string,
    targetWeight: number,
    evidence: PortfolioActionEvidence,
  ) => {
    if (quantity <= 0) return;
    actions.push({
      ticker: position.ticker,
      side: "sell",
      quantity,
      estimatedValue: roundMoney(quantity * position.price),
      currentWeight: roundMoney(weight),
      targetWeight: roundMoney(targetWeight),
      reasonCodes: [reasonCode],
      rationale,
      ...evidence,
      // P&L on THIS trade quantity at the modelled price — distinct from the
      // holding-level pnlValue in evidence. What-if only: nothing is booked
      // or recorded by the app; the user's saved holdings are the truth.
      bookedPnlValue: roundMoney(
        (position.price - position.avgCost) * quantity,
      ),
    });
    saleProceeds += quantity * position.price;
  };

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

    const weight = bookValue > 0 ? (position.value / bookValue) * 100 : 0;
    const pnlPct =
      position.avgCost > 0
        ? ((position.price - position.avgCost) / position.avgCost) * 100
        : 0;
    const decision = classifySell({
      adjustedScore: score.adjustedScore,
      confidence: score.confidence,
      dataCoverage: score.dataCoverage,
      pnlPct,
      weightPct: weight,
      quantity: position.quantity,
      price: position.price,
      bookValue,
      maxPositionPct: profile.maxPosition,
      winnerCapPct: profile.winnerCapPct,
      bandPct: profile.band,
      minTradeNotional: profile.minTradeNotional,
    });
    const sellEvidence = scoreEvidence(score, {
      price: roundMoney(position.price),
      avgCost: roundMoney(position.avgCost),
      pnlPct: roundMoney(pnlPct),
      pnlValue: roundMoney(
        (position.price - position.avgCost) * position.quantity,
      ),
      sector: position.sector,
      sectorSource: position.sectorSource,
      sectorConflict: position.sectorConflict,
    });

    if (decision.kind === "exit_all") {
      pushSell(
        position,
        weight,
        Math.floor(position.quantity),
        decision.reasonCode,
        decision.reasonCode === "MICRO_POSITION_EXIT"
          ? "Weak score on a micro-position below the staged-sell threshold: exit in full rather than staging a sub-economic fraction."
          : "Poor adjusted score with sufficient confidence and coverage; full exit modeled.",
        0,
        sellEvidence,
      );
      continue;
    }
    if (decision.kind === "sell_fraction") {
      pushSell(
        position,
        weight,
        Math.floor(position.quantity * decision.fraction),
        decision.reasonCode,
        decision.reasonCode === "WEAK_SCORE_PROTECT_GAINS"
          ? "Weak score while in profit: sell half to protect gains before they reverse."
          : "Weak score with a loss: sell a quarter now and reassess on the next run.",
        decision.targetWeightPct,
        sellEvidence,
      );
      continue;
    }
    if (decision.kind === "trim_to_weight") {
      const targetValue = (decision.targetWeightPct / 100) * bookValue;
      const quantity = Math.min(
        position.quantity,
        Math.max(
          0,
          Math.floor((position.value - targetValue) / position.price),
        ),
      );
      if (
        quantity >= 2 &&
        quantity * position.price >= profile.minTradeNotional &&
        quantity >= Math.ceil(0.05 * position.quantity)
      ) {
        pushSell(
          position,
          weight,
          quantity,
          decision.reasonCode,
          decision.reasonCode === "WINNER_CONCENTRATION_CAP"
            ? "Strong performer above the winner cap: trim to the winner cap only."
            : "Position exceeds the profile concentration limit.",
          decision.targetWeightPct,
          sellEvidence,
        );
      } else {
        // Trim rounded below the token-trade guard: surface an honest hold
        // instead of silence, so every scored holding is accounted for.
        actions.push({
          ticker: position.ticker,
          side: "hold",
          quantity: 0,
          estimatedValue: 0,
          currentWeight: roundMoney(weight),
          targetWeight: roundMoney(decision.targetWeightPct),
          reasonCodes: [decision.reasonCode],
          rationale:
            "Concentration trim below actionable size after whole-share and minimum-trade rounding; no trade modelled this run.",
          ...sellEvidence,
          bookedPnlValue: null,
        });
      }
      continue;
    }
    // kind === "hold": emit an honest scored-hold row for EVERY analysable
    // position (not just the concentration-rounding case) so the UI's held
    // scoreboard is complete. The classifier reasonCode says which gate
    // held it. Holds carry no quantity/value and book nothing.
    actions.push({
      ticker: position.ticker,
      side: "hold",
      quantity: 0,
      estimatedValue: 0,
      currentWeight: roundMoney(weight),
      targetWeight: roundMoney(
        weight > profile.maxPosition + profile.band
          ? Math.min(profile.maxPosition, weight)
          : weight,
      ),
      reasonCodes: [decision.reasonCode],
      rationale:
        decision.reasonCode === "BELOW_MIN_TRADE"
          ? "No trade: any slice would fall below the minimum trade value."
          : "No sell gate fired at current score, weight and evidence.",
      ...sellEvidence,
      bookedPnlValue: null,
    });
  }

  const scoreByTicker = new Map(
    positionScores
      .filter((s) => s.score)
      .map((s) => [s.position.ticker, s.score!]),
  );
  const remainingValueByTicker = new Map<string, number>();
  for (const position of scoredPositions) {
    const sold = actions
      .filter((a) => a.ticker === position.ticker && a.side === "sell")
      .reduce((sum, a) => sum + a.estimatedValue, 0);
    remainingValueByTicker.set(
      position.ticker,
      Math.max(0, position.value - sold),
    );
  }

  saleProceeds = roundMoney(saleProceeds);
  const proceedsUsable =
    input.saleProceedsPolicy === "sale_proceeds_extra" ? saleProceeds : 0;
  const cashFloor = Math.max(
    (profile.cashFloor / 100) * openingValue,
    freshCashBudget * 0.05,
  );
  const spendableFresh = Math.max(
    0,
    Math.min(freshCashBudget * 0.95, freshCashBudget - cashFloor),
  );
  const spendableProceeds = Math.max(0, proceedsUsable * 0.95);
  // Report the same budget the allocator can actually deploy. Gross sale
  // proceeds remain available separately as modeledSaleProceeds.
  const purchaseCapacity = roundMoney(spendableFresh + spendableProceeds);

  let allocated = 0;
  // Buy headroom is measured against the analysable book (same denominator
  // as sells) so spending proceeds cannot inflate a position past its cap.
  const projectedBaseValue = Math.max(bookValue, 0);
  const watchlist = provider.getWatchlist(input.market);
  const existingTickers = new Set(positions.map((p) => p.ticker));
  // Buy-candidate funnel observability: counts surfaced as a warning so a
  // user can see whether buys were absent because nothing was eligible,
  // nothing was affordable, or the universe was truncated.
  const universeSize = watchlist.length;
  let newCandidatesEligible = 0;
  let existingTopUpsEligible = 0;
  let candidatesSkippedNoCapacity = 0;
  let buysSkippedTokenQuantity = 0;
  let sectorCrowdingAdjustments = 0;
  type BuyCandidate = {
    ticker: string;
    price: number;
    sector: PortfolioSector | null;
    sectorSource: SectorSource;
    sectorConflict: boolean;
    score: number;
    confidence: number;
    isExisting: boolean;
    currentValue: number;
    currentWeight: number;
    evidence: PortfolioActionEvidence;
  };
  const ranked: BuyCandidate[] = [];

  // Existing holdings compete for top-ups on the same score gates as new names.
  for (const position of scoredPositions) {
    const score = scoreByTicker.get(position.ticker);
    if (!score || !isBuyEligible(score)) continue;
    existingTopUpsEligible += 1;
    ranked.push({
      ticker: position.ticker,
      price: position.price,
      sector: position.sector,
      sectorSource: position.sectorSource,
      sectorConflict: position.sectorConflict,
      score: score.adjustedScore,
      confidence: score.confidence,
      isExisting: true,
      currentValue: remainingValueByTicker.get(position.ticker) ?? 0,
      currentWeight: bookValue > 0 ? (position.value / bookValue) * 100 : 0,
      evidence: scoreEvidence(score, {
        price: roundMoney(position.price),
        avgCost: roundMoney(position.avgCost),
        pnlPct:
          position.avgCost > 0
            ? roundMoney(
                ((position.price - position.avgCost) / position.avgCost) * 100,
              )
            : null,
        pnlValue: roundMoney(
          (position.price - position.avgCost) * position.quantity,
        ),
        bookedPnlValue: null,
        sector: position.sector,
        sectorSource: position.sectorSource,
        sectorConflict: position.sectorConflict,
      }),
    });
  }

  // Filter held tickers BEFORE the cap so held names cannot consume
  // candidate slots (previous order silently dropped tail candidates).
  const selection = selectNewCandidates({
    watchlist,
    existingTickers,
    maxCandidates: MAX_NEW_CANDIDATES,
  });
  const candidatesConsidered = selection.eligibleCount;
  const candidatesTruncated = selection.truncatedCount;
  // No spendable capacity -> skip up to 100 external score/profile fetches.
  // Top-ups above already use fetched holding scores, so nothing recommended
  // is lost; this only avoids wasted Yahoo calls on a cannot-buy run.
  const spendableCapacity = spendableFresh + spendableProceeds;
  const candidateResults =
    spendableCapacity > 0
      ? await batch(selection.selected, 5, async (entry) => {
          try {
            const [score, profileData] = await Promise.all([
              provider.getScore(entry.ticker, input.market),
              provider.getProfile(entry.ticker, input.market),
            ]);
            if (
              !profileData?.price ||
              profileData.price <= 0 ||
              !isBuyEligible(score)
            )
              return null;
            const resolvedSector = resolvePortfolioSector({
              watchlistSector: entry.sector,
              providerSector: profileData.sector,
            });
            if (resolvedSector.conflict) sectorConflictCount += 1;
            return {
              ticker: entry.ticker,
              price: profileData.price,
              sector: resolvedSector.sector,
              sectorSource: resolvedSector.source,
              sectorConflict: resolvedSector.conflict,
              score: score.adjustedScore,
              confidence: score.confidence,
              isExisting: false,
              currentValue: 0,
              currentWeight: 0,
              evidence: scoreEvidence(score, {
                price: roundMoney(profileData.price),
                avgCost: null,
                pnlPct: null,
                pnlValue: null,
                bookedPnlValue: null,
                sector: resolvedSector.sector,
                sectorSource: resolvedSector.source,
                sectorConflict: resolvedSector.conflict,
              }),
            } satisfies BuyCandidate;
          } catch {
            return { unavailableTicker: entry.ticker };
          }
        })
      : [];
  if (spendableCapacity <= 0) {
    candidatesSkippedNoCapacity = selection.selected.length;
  }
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
    newCandidatesEligible += 1;
    ranked.push(candidate);
  }

  // NOTE: ranking is dynamic below. A one-time sort cannot reflect sector
  // crowding created by allocations earlier in this same run.

  const sectorWeights = new Map<string, number>();
  for (const position of scoredPositions) {
    const remaining = remainingValueByTicker.get(position.ticker) ?? 0;
    const sectorKey = position.sector ?? "Unknown";
    sectorWeights.set(
      sectorKey,
      (sectorWeights.get(sectorKey) ?? 0) + remaining,
    );
  }

  const distinctBuyTickers = new Set(ranked.map((c) => c.ticker)).size;
  const maxBuyActions = Math.min(profile.midpoint, distinctBuyTickers);
  const maxGrossTurnover = (profile.maxTurnover / 100) * openingValue;
  const sectorCapValueGlobal = (profile.maxSector / 100) * projectedBaseValue;
  const pendingCandidates = [...ranked];

  while (pendingCandidates.length > 0) {
    if (actions.filter((a) => a.side === "buy").length >= maxBuyActions) break;
    if (saleProceeds + allocated >= maxGrossTurnover) {
      warnings.push(
        "Profile gross-turnover limit reached; further buys remain unavailable.",
      );
      break;
    }

    // Re-rank after every allocation: sector crowding changes as buys fund.
    // Penalty is bounded (max 5 score points at a full sector cap), uses the
    // current sector occupancy, and is a transparency/diversification control
    // — not a correlation optimiser.
    pendingCandidates.sort((a, b) => {
      const rankA = allocationRankScore({
        adjustedScore: a.score,
        confidence: a.confidence,
        currentSectorValue: sectorWeights.get(a.sector ?? "Unknown") ?? 0,
        sectorCapValue: sectorCapValueGlobal,
      });
      const rankB = allocationRankScore({
        adjustedScore: b.score,
        confidence: b.confidence,
        currentSectorValue: sectorWeights.get(b.sector ?? "Unknown") ?? 0,
        sectorCapValue: sectorCapValueGlobal,
      });
      return (
        rankB - rankA ||
        b.confidence - a.confidence ||
        a.ticker.localeCompare(b.ticker)
      );
    });
    const candidate = pendingCandidates.shift();
    if (!candidate) break;

    const sector = candidate.sector ?? "Unknown";
    const sectorValue = sectorWeights.get(sector) ?? 0;
    const sectorCapValue = sectorCapValueGlobal;
    const sectorHeadroom =
      sector === "Unknown"
        ? Number.POSITIVE_INFINITY
        : Math.max(0, sectorCapValue - sectorValue);

    const totalSpendable = spendableFresh + spendableProceeds;
    const affordable = Math.max(
      0,
      Math.min(
        totalSpendable - allocated,
        sectorHeadroom,
        maxGrossTurnover - saleProceeds - allocated,
      ),
    );
    const quantity = buyQuantity({
      price: candidate.price,
      affordable,
      currentValue: candidate.isExisting ? candidate.currentValue : 0,
      projectedBaseValue,
      maxPositionPct: profile.maxPosition,
    });
    if (quantity <= 0) continue;
    const value = quantity * candidate.price;
    if (value < profile.minTradeNotional) continue;
    // No token buys: a 1-share buy of a very expensive stock pays full
    // ticket charges for a rounding-error position. Skip and count it so
    // the funnel warning explains the absence.
    if (!isTradableBuyQuantity(quantity)) {
      buysSkippedTokenQuantity += 1;
      continue;
    }

    const crowdingPenalty = sectorCrowdingPenalty({
      score: candidate.score,
      currentSectorValue: sectorValue,
      sectorCapValue,
    });
    if (crowdingPenalty > 0) sectorCrowdingAdjustments += 1;

    allocated += value;
    sectorWeights.set(sector, sectorValue + value);
    const baseCurrentValue = candidate.isExisting ? candidate.currentValue : 0;
    const postWeight =
      projectedBaseValue > 0
        ? ((baseCurrentValue + value) / projectedBaseValue) * 100
        : 0;

    actions.push({
      ticker: candidate.ticker,
      side: "buy",
      quantity,
      estimatedValue: roundMoney(value),
      currentWeight: roundMoney(candidate.currentWeight),
      targetWeight: roundMoney(Math.min(profile.maxPosition, postWeight)),
      reasonCodes: [
        ...(candidate.isExisting
          ? ["TOP_UP_EXISTING_HOLDING"]
          : ["NEW_CANDIDATE"]),
        "DETERMINISTIC_SCORE_RANK",
        ...(crowdingPenalty > 0 ? ["SECTOR_CROWDING_ADJUSTED"] : []),
      ],
      rationale: buyRationale(candidate.isExisting, crowdingPenalty),
      ...candidate.evidence,
    });
  }

  const staleScoreActions = actions.filter((action) => action.scoreStale);
  for (const action of staleScoreActions) {
    warnings.push(
      `${action.ticker}: recommendation uses a cached score from ${action.scoreComputedAt ?? "an earlier run"} because fresh scoring data was unavailable; reassess when provider data recovers.`,
    );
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

  // Buy-candidate funnel + universe honesty. New-name buys only ever come
  // from the fixed watchlist (never a whole-market search); say so, and
  // explain absence of buys (no capacity / none eligible / truncated /
  // token-quantity skips) instead of leaving a silent empty result.
  warnings.push(
    `Buy universe: eligible holdings plus a fixed ${universeSize}-stock watchlist for ${input.market} (not a whole-market search). ` +
      `Top-ups eligible: ${existingTopUpsEligible} held name(s). New-name candidates considered: ${candidatesConsidered}; eligible new names after score/confidence/coverage gates: ${newCandidatesEligible}` +
      (candidatesSkippedNoCapacity > 0
        ? `; ${candidatesSkippedNoCapacity} not scored because spendable purchase capacity is ₹0`
        : "") +
      (candidatesTruncated > 0
        ? `; ${candidatesTruncated} truncated by the ${MAX_NEW_CANDIDATES}-candidate cap`
        : "") +
      (buysSkippedTokenQuantity > 0
        ? `; ${buysSkippedTokenQuantity} eligible buy(s) skipped as single-share token trades`
        : "") +
      (sectorCrowdingAdjustments > 0
        ? `; sector-crowding adjustment applied to ${sectorCrowdingAdjustments} buy(s) (bounded score penalty, not a correlation optimiser)`
        : "") +
      ".",
  );
  if (sectorConflictCount > 0) {
    warnings.push(
      `Sector conflicts: ${sectorConflictCount} ticker(s) had conflicting watchlist/provider/import sector labels. The platform watchlist mapping was used for concentration caps; see sectorSource/sectorConflict in action evidence.`,
    );
  }
  if (candidatesTruncated > 0) {
    warnings.push(
      `Candidate truncation: ${candidatesTruncated} watchlist name(s) beyond the ${MAX_NEW_CANDIDATES}-candidate cap were not scored this run (held tickers are filtered before the cap).`,
    );
  }

  // Sector honesty: positions with no mapped sector are bucketed "Unknown"
  // and never counted toward a real sector cap. Surface it when material so
  // a buy sized against an incomplete sector map is visibly caveated.
  const unknownSectorValue = sectorWeights.get("Unknown") ?? 0;
  if (unknownSectorValue > 0 && bookValue > 0) {
    warnings.push(
      `Sector map incomplete: ${((unknownSectorValue / bookValue) * 100).toFixed(1)}% of the post-allocation book has no mapped sector (bucketed "Unknown" and excluded from sector-cap headroom). Treat sector-cap compliance as provisional.`,
    );
  }

  // Post-trade drift: caps were checked on the pre-trade book; sells shrink
  // the denominator, so verify no name/sector breaches its cap post-trade.
  const postTradeBook = Math.max(0, bookValue - saleProceeds + allocated);
  if (postTradeBook > 0) {
    const postValueByTicker = new Map<string, number>();
    for (const position of scoredPositions) {
      postValueByTicker.set(
        position.ticker,
        remainingValueByTicker.get(position.ticker) ?? 0,
      );
    }
    for (const action of actions) {
      if (action.side !== "buy") continue;
      postValueByTicker.set(
        action.ticker,
        (postValueByTicker.get(action.ticker) ?? 0) + action.estimatedValue,
      );
    }
    for (const [ticker, value] of postValueByTicker) {
      const weight = (value / postTradeBook) * 100;
      if (weight > profile.maxPosition) {
        warnings.push(
          `${ticker} would be ${weight.toFixed(1)}% of the post-trade book, above the ${profile.maxPosition}% single-name cap (caps are checked pre-trade; sells shrink the denominator).`,
        );
      }
    }
    for (const [sector, value] of sectorWeights) {
      if (sector === "Unknown") continue;
      const weight = (value / postTradeBook) * 100;
      if (weight > profile.maxSector) {
        warnings.push(
          `Sector ${sector} would be ${weight.toFixed(1)}% of the post-trade book, above the ${profile.maxSector}% sector cap.`,
        );
      }
    }
  }

  // A complete analysis with no trades is a valid result (every holding held
  // under the evidence gates) — say so explicitly, especially at ₹0 fresh
  // cash where an empty table otherwise reads like a broken run. Hold rows
  // are diagnostics, not trades, so they don't suppress this message.
  const tradeActions = actions.filter((a) => a.side !== "hold");
  if (tradeActions.length === 0 && status !== "blocked") {
    warnings.push(
      freshCashBudget <= 0
        ? "No buy, sell, or trim actions triggered: no holding met a sell gate, and with ₹0 fresh cash there is no purchase capacity. Add fresh cash, or reassess after scores/prices move."
        : "No buy, sell, or trim actions triggered: every holding was held under the current evidence gates and no buy cleared its gates within budget.",
    );
  }

  const freshUsed = Math.min(allocated, spendableFresh);
  const proceedsUsed = Math.max(0, allocated - freshUsed);
  warnings.push(
    "Estimated model values exclude taxes, fees, spread, slippage, settlement, and real-time liquidity.",
  );

  sortRecommendationsByPriority(actions);

  const fingerprintInput = [
    PORTFOLIO_RULES_VERSION,
    input.market,
    input.riskProfile,
    input.freshCashBudgetMinor,
    input.saleProceedsPolicy,
    positions
      .map(
        (p) =>
          `${p.ticker}:${p.quantity}:${p.price}:${p.sector ?? "Unknown"}:${p.sectorSource}`,
      )
      .join("|"),
    // Score evidence is part of the analysis output; include it so a score
    // move (not just a price move) produces a different fingerprint.
    actions
      .map(
        (a) =>
          `${a.ticker}:${a.side}:${a.quantity}:${a.adjustedScore ?? ""}:${a.confidence ?? ""}:${a.benchmarkVersion ?? ""}:${a.scoreComputedAt ?? ""}:${a.sector ?? "Unknown"}:${a.sectorSource ?? ""}`,
      )
      .join("|"),
  ].join(":");
  const analysisFingerprint = Buffer.from(fingerprintInput)
    .toString("base64url")
    .slice(0, 64);

  return {
    status,
    blockedHoldings: dedupedExcluded.map((e) => e.ticker),
    excludedHoldings: dedupedExcluded,
    rulesVersion: PORTFOLIO_RULES_VERSION,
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
