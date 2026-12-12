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
