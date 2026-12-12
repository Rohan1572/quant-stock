import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  calculatePurchaseCapacity,
  isWeakPortfolioCode,
  PORTFOLIO_PROFILES,
} from "../src/lib/quant/portfolioRules";

describe("portfolio rules", () => {
  it("rejects malformed and predictable 10-digit codes", () => {
    assert.equal(isWeakPortfolioCode("12345"), true);
    assert.equal(isWeakPortfolioCode("0000000000"), true);
    assert.equal(isWeakPortfolioCode("1234567890"), true);
    assert.equal(isWeakPortfolioCode("0987654321"), true);
    assert.equal(isWeakPortfolioCode("4827391056"), false);
  });

  it("adds proceeds to fresh cash only in the additive policy", () => {
    assert.equal(
      calculatePurchaseCapacity(500000, 2000000, "sale_proceeds_extra"),
      2500000,
    );
    assert.equal(
      calculatePurchaseCapacity(500000, 2000000, "fresh_cash_only"),
      500000,
    );
  });

  it("keeps profile limits bounded and deterministic", () => {
    assert.equal(PORTFOLIO_PROFILES.conservative.maxPosition, 12);
    assert.equal(PORTFOLIO_PROFILES.balanced.maxPosition, 15);
    assert.equal(PORTFOLIO_PROFILES.growth.maxPosition, 20);
    assert.equal(PORTFOLIO_PROFILES.balanced.maxTurnover, 30);
    assert.ok(PORTFOLIO_PROFILES.balanced.minTradeNotional >= 500);
  });
});
