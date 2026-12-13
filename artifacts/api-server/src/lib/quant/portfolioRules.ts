export type RiskProfile = "conservative" | "balanced" | "growth";
export type SalePolicy = "fresh_cash_only" | "sale_proceeds_extra";

export const PORTFOLIO_PROFILES = {
  conservative: {
    maxPosition: 12,
    maxSector: 25,
    cashFloor: 5,
    band: 5,
    midpoint: 25,
    maxTurnover: 20,
    minTradeNotional: 500,
  },
  balanced: {
    maxPosition: 15,
    maxSector: 30,
    cashFloor: 3,
    band: 4,
    midpoint: 20,
    maxTurnover: 30,
    minTradeNotional: 500,
  },
  growth: {
    maxPosition: 20,
    maxSector: 35,
    cashFloor: 1,
    band: 3,
    midpoint: 15,
    maxTurnover: 40,
    minTradeNotional: 500,
  },
} as const;

// Yahoo symbols for holdings whose stored ticker does not resolve to any
// price data. Older imports mapped these tickers incorrectly; the corrected
// symbol is tried before excluding the holding.
export const YAHOO_TICKER_CORRECTIONS: Record<string, string> = {
  "BAJHFL.NS": "BAJAJHFL.NS",
  "RAMAPHOS.NS": "RAMAPHO.NS",
  "NSE.NS": "NSE.BO",
};

/**
 * Ordered probe list for a stored ticker that returned no usable price:
 * the known Yahoo correction (if any), then the other Indian listing of the
 * same symbol. Returns [] for non-Indian tickers.
 */
export function tickerCorrectionCandidates(ticker: string): string[] {
  const normalized = ticker.toUpperCase();
  const corrected = YAHOO_TICKER_CORRECTIONS[normalized];
  const candidates: string[] = [];
  if (corrected) candidates.push(corrected);
  if (normalized.endsWith(".NS")) {
    candidates.push(`${normalized.slice(0, -3)}.BO`);
  } else if (normalized.endsWith(".BO")) {
    candidates.push(`${normalized.slice(0, -3)}.NS`);
  }
  return [...new Set(candidates)].filter(
    (candidate) => candidate !== normalized,
  );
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
 * ISIN search hits, the known Yahoo corrections, and finally the other
 * Indian listing. Deduped, stored ticker excluded.
 */
export function tickerResolutionCandidates(input: {
  ticker: string;
  isin?: string | null;
  searchCandidates: TickerSearchCandidate[];
}): string[] {
  const stored = input.ticker.toUpperCase();
  return [
    ...rankTickerCandidates(input.searchCandidates),
    ...tickerCorrectionCandidates(stored),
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
