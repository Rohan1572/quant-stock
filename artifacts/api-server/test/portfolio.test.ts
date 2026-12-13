import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  alternativeListingCandidates,
  calculatePurchaseCapacity,
  isWeakPortfolioCode,
  PORTFOLIO_PROFILES,
  rankTickerCandidates,
  tickerResolutionCandidates,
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

  it("falls back to the other Indian listing for unpriced tickers", () => {
    assert.deepEqual(alternativeListingCandidates("NSE.NS"), ["NSE.BO"]);
    assert.deepEqual(alternativeListingCandidates("XYZ.NS"), ["XYZ.BO"]);
    assert.deepEqual(alternativeListingCandidates("XYZ.BO"), ["XYZ.NS"]);
    assert.deepEqual(alternativeListingCandidates("xyz.ns"), ["XYZ.BO"]);
    assert.deepEqual(alternativeListingCandidates("AAPL"), []);
    assert.deepEqual(alternativeListingCandidates("BRK.B"), []);
  });

  it("ranks ISIN search hits with the NSE listing ahead of BSE", () => {
    const ranked = rankTickerCandidates([
      {
        ticker: "BAJAJHFL.BO",
        companyName: "Bajaj Housing Finance Limited",
        viaIsin: true,
      },
      {
        ticker: "BAJAJHFL.NS",
        companyName: "Bajaj Housing Finance Limited",
        viaIsin: true,
      },
    ]);
    assert.deepEqual(ranked, ["BAJAJHFL.NS", "BAJAJHFL.BO"]);
  });

  it("resolves by ISIN hits, then the other listing", () => {
    assert.deepEqual(
      tickerResolutionCandidates({
        ticker: "XYZ.NS",
        isin: "INE377Y01014",
        searchCandidates: [
          {
            ticker: "BAJAJHFL.BO",
            companyName: "Bajaj Housing Finance Limited",
            viaIsin: true,
          },
          {
            ticker: "BAJAJHFL.NS",
            companyName: "Bajaj Housing Finance Limited",
            viaIsin: true,
          },
        ],
      }),
      ["BAJAJHFL.NS", "BAJAJHFL.BO", "XYZ.BO"],
    );
    // No search hits: the other Indian listing is the only probe left.
    assert.deepEqual(
      tickerResolutionCandidates({
        ticker: "RAMAPHO.BO",
        isin: "INE809A01032",
        searchCandidates: [],
      }),
      ["RAMAPHO.NS"],
    );
    // A BSE-only listing (NSE) resolves through its ISIN hit.
    assert.deepEqual(
      tickerResolutionCandidates({
        ticker: "NSE.NS",
        isin: "INE721I01024",
        searchCandidates: [
          {
            ticker: "NSE.BO",
            companyName: "National Stock Exchange of Ind",
            viaIsin: true,
          },
        ],
      }),
      ["NSE.BO"],
    );
  });

  it("keeps profile limits bounded and deterministic", () => {
    assert.equal(PORTFOLIO_PROFILES.conservative.maxPosition, 12);
    assert.equal(PORTFOLIO_PROFILES.balanced.maxPosition, 15);
    assert.equal(PORTFOLIO_PROFILES.growth.maxPosition, 20);
    assert.equal(PORTFOLIO_PROFILES.conservative.maxTurnover, 100);
    assert.equal(PORTFOLIO_PROFILES.balanced.maxTurnover, 100);
    assert.equal(PORTFOLIO_PROFILES.growth.maxTurnover, 100);
    assert.ok(PORTFOLIO_PROFILES.balanced.minTradeNotional >= 500);
  });
});
