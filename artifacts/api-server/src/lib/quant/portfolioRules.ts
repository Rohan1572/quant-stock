export type RiskProfile = "conservative" | "balanced" | "growth";
export type SalePolicy = "fresh_cash_only" | "sale_proceeds_extra";

export const PORTFOLIO_PROFILES = {
  conservative: {
    maxPosition: 12,
    winnerCapPct: 20,
    maxSector: 25,
    cashFloor: 5,
    band: 5,
    midpoint: 25,
    maxTurnover: 100,
    minTradeNotional: 500,
  },
  balanced: {
    maxPosition: 15,
    winnerCapPct: 25,
    maxSector: 30,
    cashFloor: 3,
    band: 4,
    midpoint: 20,
    maxTurnover: 100,
    minTradeNotional: 500,
  },
  growth: {
    maxPosition: 20,
    winnerCapPct: 35,
    maxSector: 35,
    cashFloor: 1,
    band: 3,
    midpoint: 15,
    maxTurnover: 100,
    minTradeNotional: 500,
  },
} as const;

/** Minimum adjusted score (0-100) for a buy/top-up. 55 = low end of "positive". */
const MIN_BUY_ADJUSTED_SCORE = 55;

/** New-name candidates scored per analysis (existing holdings are always scored separately). */
export const MAX_NEW_CANDIDATES = 100;

/** Bump when buy eligibility, candidate selection or sizing rules change. */
export const PORTFOLIO_RULES_VERSION = "portfolio-rules-v8" as const;

/**
 * Canonical portfolio sector taxonomy. This is the platform's eleven-sector
 * view used for benchmark lookup and concentration control. Provider/import
 * labels are normalised into it; unmapped labels remain explicitly unknown
 * rather than silently creating a new risk bucket.
 */
export type PortfolioSector =
  | "Financial Services"
  | "Technology"
  | "Energy"
  | "Utilities"
  | "Consumer Defensive"
  | "Consumer Cyclical"
  | "Healthcare"
  | "Basic Materials"
  | "Industrials"
  | "Communication Services"
  | "Real Estate";
export type SectorSource = "watchlist" | "provider" | "import" | "unknown";

/** Minimal watchlist shape needed by portfolio candidate selection. */
export interface WatchlistEntryLike {
  ticker: string;
  companyName?: string;
  sector: string;
}

export interface ResolvedPortfolioSector {
  sector: PortfolioSector | null;
  source: SectorSource;
  /** True when two supplied labels disagreed after normalisation. */
  conflict: boolean;
  /** Normalised supplied labels, retained for audit/debug evidence. */
  suppliedSectors: string[];
}

const SECTOR_ALIASES = new Map<string, PortfolioSector>([
  ["financial services", "Financial Services"],
  ["finance", "Financial Services"],
  ["banking", "Financial Services"],
  ["technology", "Technology"],
  ["information technology", "Technology"],
  ["tech", "Technology"],
  ["energy", "Energy"],
  ["oil & gas", "Energy"],
  ["oil and gas", "Energy"],
  ["utilities", "Utilities"],
  ["utility", "Utilities"],
  ["consumer defensive", "Consumer Defensive"],
  ["consumer staples", "Consumer Defensive"],
  ["fmcg", "Consumer Defensive"],
  ["consumer cyclical", "Consumer Cyclical"],
  ["consumer discretionary", "Consumer Cyclical"],
  ["healthcare", "Healthcare"],
  ["health care", "Healthcare"],
  ["pharmaceuticals", "Healthcare"],
  ["pharma", "Healthcare"],
  ["basic materials", "Basic Materials"],
  ["materials", "Basic Materials"],
  ["metals & mining", "Basic Materials"],
  ["metals and mining", "Basic Materials"],
  ["industrials", "Industrials"],
  ["industrial", "Industrials"],
  ["capital goods", "Industrials"],
  ["communication services", "Communication Services"],
  ["communications", "Communication Services"],
  ["telecom", "Communication Services"],
  ["telecommunication", "Communication Services"],
  ["real estate", "Real Estate"],
  ["property", "Real Estate"],
]);

export function normalizePortfolioSector(
  value: string | null | undefined,
): PortfolioSector | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  return SECTOR_ALIASES.get(normalized) ?? null;
}

/**
 * Resolve one effective sector using a strict precedence:
 * platform watchlist > provider profile > import file > unknown.
 * Conflicts are reported, never silently averaged or hidden. The watchlist
 * wins because portfolio concentration governance needs one stable taxonomy.
 */
export function resolvePortfolioSector(input: {
  watchlistSector?: string | null;
  providerSector?: string | null;
  importSector?: string | null;
}): ResolvedPortfolioSector {
  const layers = [
    { source: "watchlist" as const, value: input.watchlistSector },
    { source: "provider" as const, value: input.providerSector },
    { source: "import" as const, value: input.importSector },
  ];
  const suppliedSectors = layers
    .map((layer) =>
      layer.value ? layer.value.trim().replace(/\s+/g, " ") : "",
    )
    .filter(Boolean);
  const distinctCanonical = new Set(
    layers
      .map((layer) => normalizePortfolioSector(layer.value))
      .filter((sector): sector is PortfolioSector => sector !== null),
  );
  for (const layer of layers) {
    const sector = normalizePortfolioSector(layer.value);
    if (sector) {
      return {
        sector,
        source: layer.source,
        conflict: distinctCanonical.size > 1,
        suppliedSectors,
      };
    }
  }
  return {
    sector: null,
    source: "unknown",
    conflict: distinctCanonical.size > 1,
    suppliedSectors,
  };
}

/**
 * Transparent allocation-ranking adjustment. Scores remain primary, but a
 * candidate in a sector already materially funded during this run receives
 * a bounded penalty. This is a crowding control, not an optimiser and not a
 * claim that sector membership measures return correlation.
 */
export function sectorCrowdingPenalty(input: {
  score: number;
  currentSectorValue: number;
  sectorCapValue: number;
}): number {
  if (!Number.isFinite(input.score)) return 0;
  if (input.sectorCapValue <= 0 || input.currentSectorValue <= 0) return 0;
  const occupiedShareOfCap = Math.min(
    1,
    Math.max(0, input.currentSectorValue / input.sectorCapValue),
  );
  return 5 * occupiedShareOfCap;
}

export function allocationRankScore(input: {
  adjustedScore: number;
  confidence: number;
  currentSectorValue: number;
  sectorCapValue: number;
}): number {
  return (
    input.adjustedScore -
    sectorCrowdingPenalty({
      score: input.adjustedScore,
      currentSectorValue: input.currentSectorValue,
      sectorCapValue: input.sectorCapValue,
    })
  );
}

// --- Sell classification (pure; gated so thin evidence never forces a sale) ---

export interface SellClassifierInput {
  adjustedScore: number;
  confidence: number;
  dataCoverage: number;
  /** Unrealised P&L %. */
  pnlPct: number;
  /** Position weight % of the analysable book. */
  weightPct: number;
  quantity: number;
  price: number;
  bookValue: number;
  maxPositionPct: number;
  winnerCapPct: number;
  bandPct: number;
  minTradeNotional: number;
}

export type SellClassification =
  | { kind: "exit_all"; reasonCode: string; targetWeightPct: number }
  | {
      kind: "sell_fraction";
      fraction: number;
      reasonCode: string;
      targetWeightPct: number;
    }
  | { kind: "trim_to_weight"; targetWeightPct: number; reasonCode: string }
  | { kind: "hold"; reasonCode: "NO_TRADE_THRESHOLD" | "BELOW_MIN_TRADE" };

const WEAK_PROFIT_SELL_FRACTION = 0.5;
const WEAK_LOSS_SELL_FRACTION = 0.25;
/**
 * Staged weak-score sells only apply to real positions, not micro-holdings.
 * The threshold scales with the book (1% of book value) instead of a fixed
 * ₹10,000: on a small, fragmented book a fixed rupee gate blocks every
 * weak-name sale and the review recommends nothing, while on a large book
 * 1% is still a genuine position. The absolute floor is the profile's
 * minTradeNotional (₹500), so a staged slice is always a real trade.
 */
const MIN_STAGED_SELL_WEIGHT_PCT = 1;
const MIN_STAGED_SELL_POSITION_VALUE = 500;
/** A staged slice below this share of the position is a token trade, not an exit stage. */
const MIN_STAGED_SELL_FRACTION_OF_POSITION = 0.1;
/** Max weight a severe trim may remove in one run (then reassess). */
const MAX_SEVERE_TRIM_PP = 15;

/** Minimum position value for a staged (fractional) weak-score sell. */
export function minStagedSellPositionValue(bookValue: number): number {
  const scaled = (MIN_STAGED_SELL_WEIGHT_PCT / 100) * Math.max(bookValue, 0);
  return Math.max(MIN_STAGED_SELL_POSITION_VALUE, scaled);
}

function isConfirmedPoor(input: SellClassifierInput): boolean {
  return (
    input.adjustedScore < 30 &&
    input.confidence >= 60 &&
    input.dataCoverage >= 0.7
  );
}

function isWeakEvidenced(input: SellClassifierInput): boolean {
  return (
    input.adjustedScore < 45 &&
    input.confidence >= 55 &&
    input.dataCoverage >= 0.6
  );
}

function isWinner(input: SellClassifierInput): boolean {
  return input.adjustedScore >= 65 && input.confidence >= 60;
}

function weakSell(input: SellClassifierInput): SellClassification {
  const positionValue = input.quantity * input.price;
  const stagedMinimum = minStagedSellPositionValue(input.bookValue);
  if (positionValue < stagedMinimum) {
    // Dust position: a staged fraction would be sub-economic (a quarter of a
    // ₹1,500 line, or 0 shares of a 1-share line). If the evidence is weak
    // enough to stage-sell a larger line, clean the dust line up in full —
    // one exit, one set of charges, proceeds available for redeployment.
    // Below the trade notional even a full exit is not worth modelling.
    if (positionValue < input.minTradeNotional)
      return { kind: "hold", reasonCode: "BELOW_MIN_TRADE" };
    return {
      kind: "exit_all",
      reasonCode: "MICRO_POSITION_EXIT",
      targetWeightPct: 0,
    };
  }
  const inProfit = input.pnlPct > 0;
  const fraction = inProfit
    ? WEAK_PROFIT_SELL_FRACTION
    : WEAK_LOSS_SELL_FRACTION;
  const qty = Math.floor(input.quantity * fraction);
  // No token trades: a staged slice must clear the rupee minimum, at least
  // 10% of the position, and never be a single share. Selling 1 of 4 shares
  // pays full ticket charges to keep 75% of a weak name — the fractional
  // exit is theatre. Sub-threshold slices escalate to the dust decision
  // (full exit) when the position itself clears the trade notional.
  const meetsMin =
    qty >= 2 &&
    qty * input.price >= input.minTradeNotional &&
    qty >= Math.ceil(MIN_STAGED_SELL_FRACTION_OF_POSITION * input.quantity);
  if (!meetsMin) {
    if (positionValue >= input.minTradeNotional)
      return {
        kind: "exit_all",
        reasonCode: "MICRO_POSITION_EXIT",
        targetWeightPct: 0,
      };
    return { kind: "hold", reasonCode: "BELOW_MIN_TRADE" };
  }
  return {
    kind: "sell_fraction",
    fraction,
    reasonCode: inProfit
      ? "WEAK_SCORE_PROTECT_GAINS"
      : "WEAK_SCORE_STAGED_EXIT",
    targetWeightPct: Math.max(0, input.weightPct * (1 - fraction)),
  };
}

function severeSell(input: SellClassifierInput): SellClassification {
  const winner = isWinner(input);
  const cap = winner ? input.winnerCapPct : input.maxPositionPct;
  // Stage the exit: never remove more than MAX_SEVERE_TRIM_PP in one run.
  const target = Math.max(cap, input.weightPct - MAX_SEVERE_TRIM_PP);
  if (input.weightPct <= target)
    return { kind: "hold", reasonCode: "NO_TRADE_THRESHOLD" };
  return {
    kind: "trim_to_weight",
    targetWeightPct: target,
    reasonCode: winner ? "WINNER_CONCENTRATION_CAP" : "SEVERE_CONCENTRATION",
  };
}

function bandSell(input: SellClassifierInput): SellClassification {
  const deviation =
    input.weightPct - Math.min(input.maxPositionPct, input.weightPct);
  if (deviation <= input.bandPct)
    return { kind: "hold", reasonCode: "NO_TRADE_THRESHOLD" };
  const excessValue = ((deviation - input.bandPct) / 100) * input.bookValue;
  const qty = Math.floor(excessValue / input.price);
  if (qty <= 0) return { kind: "hold", reasonCode: "NO_TRADE_THRESHOLD" };
  if (qty * input.price < input.minTradeNotional)
    return { kind: "hold", reasonCode: "BELOW_MIN_TRADE" };
  return {
    kind: "trim_to_weight",
    targetWeightPct: Math.min(input.maxPositionPct, input.weightPct),
    reasonCode: "OVERWEIGHT_NO_TRADE_BAND",
  };
}

export function classifySell(input: SellClassifierInput): SellClassification {
  if (isConfirmedPoor(input))
    return {
      kind: "exit_all",
      reasonCode: "POOR_FUNDAMENTALS_CONFIRMED",
      targetWeightPct: 0,
    };
  if (isWeakEvidenced(input)) return weakSell(input);
  if (input.weightPct > input.maxPositionPct + 10) return severeSell(input);
  return bandSell(input);
}

/**
 * Headroom-limited buy quantity. A new name may reach maxPosition; an existing
 * holding may only be topped up to maxPosition. Never exceeds affordable/price.
 */
export function buyQuantity(input: {
  price: number;
  affordable: number;
  currentValue: number;
  projectedBaseValue: number;
  maxPositionPct: number;
}): number {
  if (input.price <= 0 || input.affordable <= 0) return 0;
  const capValue = (input.maxPositionPct / 100) * input.projectedBaseValue;
  const headroom = Math.max(0, capValue - input.currentValue);
  const budget = Math.min(input.affordable, headroom);
  return Math.floor(budget / input.price);
}

/**
 * Economic-sense guard for buys, mirroring the sell-side token-trade rule:
 * a 1-share buy of a ₹5,491 stock clears the ₹500 notional yet is pure
 * ticket-charge theatre. Require at least 2 shares. (Value ≥ minTradeNotional
 * is enforced by the caller.) Returns true when the quantity is tradable.
 */
export function isTradableBuyQuantity(quantity: number): boolean {
  return Number.isFinite(quantity) && quantity >= 2;
}

/**
 * Select new-name candidates to score: drop tickers already held FIRST,
 * then cap. (Previously the watchlist was sliced to 100 before filtering,
 * so held names consumed slots and tail candidates were silently never
 * scored — order-dependent candidate loss.) Returns the selected entries
 * plus how many eligible candidates were truncated by the cap.
 */
export function selectNewCandidates<T extends { ticker: string }>(input: {
  watchlist: readonly T[];
  existingTickers: ReadonlySet<string>;
  maxCandidates: number;
}): { selected: T[]; truncatedCount: number; eligibleCount: number } {
  const held = new Set(
    [...input.existingTickers].map((ticker) => ticker.toUpperCase()),
  );
  const eligible = input.watchlist.filter(
    (entry) => !held.has(entry.ticker.toUpperCase()),
  );
  const cap = Math.max(0, Math.floor(input.maxCandidates));
  return {
    selected: eligible.slice(0, cap),
    truncatedCount: Math.max(0, eligible.length - cap),
    eligibleCount: eligible.length,
  };
}

export function isBuyEligible(score: {
  adjustedScore: number;
  confidence: number;
  dataCoverage: number;
}): boolean {
  return (
    score.adjustedScore >= MIN_BUY_ADJUSTED_SCORE &&
    score.confidence >= 50 &&
    score.dataCoverage >= 0.5
  );
}

/**
 * The other Indian listing of a ticker whose stored symbol returned no
 * usable price (e.g. XYZ.NS when only XYZ.BO trades). Returns [] for
 * non-Indian tickers.
 */
export function alternativeListingCandidates(ticker: string): string[] {
  const normalized = ticker.toUpperCase();
  if (normalized.endsWith(".NS")) {
    return [`${normalized.slice(0, -3)}.BO`];
  }
  if (normalized.endsWith(".BO")) {
    return [`${normalized.slice(0, -3)}.NS`];
  }
  return [];
}

/** One Yahoo search hit that could stand in for a holding's stored ticker. */
export interface TickerSearchCandidate {
  ticker: string;
  companyName: string;
  /** True when the hit came from an ISIN lookup (exact identifier match). */
  viaIsin: boolean;
}

/**
 * Order ISIN search hits for a holding whose stored ticker returned no
 * price, preferring the NSE listing over the BSE one.
 */
export function rankTickerCandidates(
  candidates: TickerSearchCandidate[],
): string[] {
  const rank = (candidate: TickerSearchCandidate): number =>
    candidate.ticker.endsWith(".BO") ? 1 : 0;
  return [...candidates]
    .sort((a, b) => rank(a) - rank(b) || a.ticker.localeCompare(b.ticker))
    .map((candidate) => candidate.ticker);
}

/**
 * Full ordered probe list when a stored ticker has no usable price:
 * ISIN search hits first, then the other Indian listing. Deduped, stored
 * ticker excluded.
 */
export function tickerResolutionCandidates(input: {
  ticker: string;
  isin?: string | null;
  searchCandidates: TickerSearchCandidate[];
}): string[] {
  const stored = input.ticker.toUpperCase();
  return [
    ...rankTickerCandidates(input.searchCandidates),
    ...alternativeListingCandidates(stored),
  ].filter(
    (candidate, index, all) =>
      candidate !== stored && all.indexOf(candidate) === index,
  );
}

export function isWeakPortfolioCode(code: string): boolean {
  return (
    !/^\d{10}$/.test(code) ||
    /^(\d)\1{9}$/.test(code) ||
    code === "1234567890" ||
    code === "0987654321"
  );
}

export function calculatePurchaseCapacity(
  freshCashBudgetMinor: number,
  modeledSaleProceedsMinor: number,
  saleProceedsPolicy: SalePolicy,
): number {
  const fresh = Math.max(0, freshCashBudgetMinor);
  const proceeds =
    saleProceedsPolicy === "sale_proceeds_extra"
      ? Math.max(0, modeledSaleProceedsMinor)
      : 0;
  return fresh + proceeds;
}
