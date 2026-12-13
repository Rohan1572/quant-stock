export type RiskProfile = "conservative" | "balanced" | "growth";
export type SalePolicy = "fresh_cash_only" | "sale_proceeds_extra";

export const PORTFOLIO_PROFILES = {
  conservative: {
    maxPosition: 12,
    maxSector: 25,
    cashFloor: 5,
    band: 5,
    midpoint: 25,
    maxTurnover: 100,
    minTradeNotional: 500,
  },
  balanced: {
    maxPosition: 15,
    maxSector: 30,
    cashFloor: 3,
    band: 4,
    midpoint: 20,
    maxTurnover: 100,
    minTradeNotional: 500,
  },
  growth: {
    maxPosition: 20,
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
