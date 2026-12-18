import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  allocationRankScore,
  alternativeListingCandidates,
  buyQuantity,
  calculatePurchaseCapacity,
  classifySell,
  isBuyEligible,
  isTradableBuyQuantity,
  minStagedSellPositionValue,
  normalizePortfolioSector,
  isWeakPortfolioCode,
  PORTFOLIO_PROFILES,
  PORTFOLIO_RULES_VERSION,
  rankTickerCandidates,
  resolvePortfolioSector,
  sectorCrowdingPenalty,
  selectNewCandidates,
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

  it("requires a positive score for buys", () => {
    assert.equal(
      isBuyEligible({ adjustedScore: 55, confidence: 50, dataCoverage: 0.5 }),
      true,
    );
    assert.equal(
      isBuyEligible({ adjustedScore: 54.9, confidence: 90, dataCoverage: 0.9 }),
      false,
    );
    assert.equal(
      isBuyEligible({ adjustedScore: 90, confidence: 49, dataCoverage: 0.9 }),
      false,
    );
  });

  it("caps a buy at the remaining position headroom", () => {
    // New name: 20% of 500k = 100k cap, but only 110k affordable -> 100 shares @1000.
    assert.equal(
      buyQuantity({
        price: 1000,
        affordable: 110000,
        currentValue: 0,
        projectedBaseValue: 500000,
        maxPositionPct: 20,
      }),
      100,
    );
    // Existing holding: 90k already held, cap 100k -> only 10 more shares.
    assert.equal(
      buyQuantity({
        price: 1000,
        affordable: 110000,
        currentValue: 90000,
        projectedBaseValue: 500000,
        maxPositionPct: 20,
      }),
      10,
    );
    // Already at/above cap: no top-up.
    assert.equal(
      buyQuantity({
        price: 1000,
        affordable: 110000,
        currentValue: 100000,
        projectedBaseValue: 500000,
        maxPositionPct: 20,
      }),
      0,
    );
  });

  it("classifies sells by score, P&L and weight with evidence gates", () => {
    const base = {
      adjustedScore: 70,
      confidence: 80,
      dataCoverage: 0.8,
      pnlPct: 10,
      weightPct: 5,
      quantity: 100,
      price: 100,
      bookValue: 200000,
      maxPositionPct: 20,
      winnerCapPct: 35,
      bandPct: 3,
      minTradeNotional: 500,
    };
    // Confirmed poor -> exit all.
    assert.equal(classifySell({ ...base, adjustedScore: 20 }).kind, "exit_all");
    // Weak + profit -> sell half.
    const profit = classifySell({ ...base, adjustedScore: 40 });
    assert.equal(profit.kind, "sell_fraction");
    if (profit.kind === "sell_fraction")
      assert.equal(profit.reasonCode, "WEAK_SCORE_PROTECT_GAINS");
    // Weak + loss -> sell quarter.
    const loss = classifySell({ ...base, adjustedScore: 40, pnlPct: -5 });
    assert.equal(loss.kind, "sell_fraction");
    if (loss.kind === "sell_fraction")
      assert.equal(loss.reasonCode, "WEAK_SCORE_STAGED_EXIT");
    // Weak but thin evidence -> no forced sale.
    assert.equal(
      classifySell({ ...base, adjustedScore: 40, confidence: 30 }).kind,
      "hold",
    );
    // Winner at 53% -> staged trim toward winner cap (max 15pp per run).
    const winner = classifySell({ ...base, weightPct: 53 });
    assert.equal(winner.kind, "trim_to_weight");
    if (winner.kind === "trim_to_weight") {
      assert.equal(winner.targetWeightPct, 38);
      assert.equal(winner.reasonCode, "WINNER_CONCENTRATION_CAP");
    }
    // Non-winner at 53% -> staged severe trim (53-15=38), not straight to 20%.
    const severe = classifySell({
      ...base,
      weightPct: 53,
      adjustedScore: 50,
    });
    assert.equal(severe.kind, "trim_to_weight");
    if (severe.kind === "trim_to_weight")
      assert.equal(severe.targetWeightPct, 38);
    // Staged-sell minimum scales with the book (1%, floored at ₹500) instead
    // of a fixed ₹10,000 that silenced every weak sale on a small book.
    assert.equal(minStagedSellPositionValue(200000), 2000);
    assert.equal(minStagedSellPositionValue(167690), 1676.9);
    assert.equal(minStagedSellPositionValue(20000), 500);
    assert.equal(minStagedSellPositionValue(0), 500);
    // Weak micro-position (>= ₹500, below the staged minimum) -> full exit.
    const micro = classifySell({
      ...base,
      adjustedScore: 40,
      quantity: 15,
      price: 100,
    });
    assert.equal(micro.kind, "exit_all");
    if (micro.kind === "exit_all")
      assert.equal(micro.reasonCode, "MICRO_POSITION_EXIT");
    // Dust below the trade notional -> hold (not worth modelling an exit).
    assert.equal(
      classifySell({ ...base, adjustedScore: 40, quantity: 4, price: 100 })
        .kind,
      "hold",
    );
    // Boundary on a ₹1.68L book: ₹1,500 line still exits in full; ₹2,000 stages.
    const scaled = classifySell({
      ...base,
      adjustedScore: 40,
      pnlPct: -5,
      quantity: 15,
      price: 100,
      bookValue: 167690,
    });
    assert.equal(scaled.kind, "exit_all"); // 1500 < 1676.9 staged minimum
    const staged = classifySell({
      ...base,
      adjustedScore: 40,
      pnlPct: -5,
      quantity: 20,
      price: 100,
      bookValue: 167690,
    });
    assert.equal(staged.kind, "sell_fraction"); // 2000 >= 1676.9
    // Tiny position: fraction rounds below min notional -> hold.
    assert.equal(
      classifySell({
        ...base,
        adjustedScore: 40,
        quantity: 2,
        price: 10,
      }).kind,
      "hold",
    );
    // No token trades (v6): a 1-share staged slice escalates to a full dust
    // exit instead of a fractional "action". COCHINSHIP-like: 4 shares @1124
    // = ₹4,496 clears the ₹2,000 staged minimum, but floor(4*0.25) = 1 share.
    const token = classifySell({
      ...base,
      adjustedScore: 35,
      pnlPct: -22,
      quantity: 4,
      price: 1124,
    });
    assert.equal(token.kind, "exit_all");
    if (token.kind === "exit_all")
      assert.equal(token.reasonCode, "MICRO_POSITION_EXIT");
    // MAZDOCK-like: 5 shares @1918, weak + loss -> floor(5*0.25)=1 -> escalate.
    const token2 = classifySell({
      ...base,
      adjustedScore: 38,
      pnlPct: -23,
      quantity: 5,
      price: 1918,
    });
    assert.equal(token2.kind, "exit_all");
    // Genuine staged exit still works: NTPCGREEN-like 80 shares -> 20.
    const genuine = classifySell({
      ...base,
      adjustedScore: 39,
      quantity: 80,
      price: 81,
      pnlPct: -40,
    });
    assert.equal(genuine.kind, "sell_fraction");
    if (genuine.kind === "sell_fraction")
      assert.equal(genuine.reasonCode, "WEAK_SCORE_STAGED_EXIT");
  });

  it("rejects single-share token buys but allows genuine quantities", () => {
    assert.equal(isTradableBuyQuantity(0), false);
    assert.equal(isTradableBuyQuantity(1), false);
    assert.equal(isTradableBuyQuantity(2), true);
    assert.equal(isTradableBuyQuantity(16), true);
    assert.equal(isTradableBuyQuantity(Number.NaN), false);
    // The motivating case: one HEROMOTOCO-like share clears ₹500 yet is
    // ticket-charge theatre; buyQuantity itself stays a pure headroom cap.
    assert.equal(
      buyQuantity({
        price: 5491,
        affordable: 6000,
        currentValue: 0,
        projectedBaseValue: 162047,
        maxPositionPct: 20,
      }),
      1,
    );
    assert.equal(isTradableBuyQuantity(1), false);
    assert.equal(PORTFOLIO_RULES_VERSION, "portfolio-rules-v10");
  });

  it("resolves sectors watchlist-first, normalises aliases, and flags conflicts", () => {
    assert.equal(normalizePortfolioSector("  Oil & Gas "), "Energy");
    assert.equal(
      normalizePortfolioSector("Consumer Staples"),
      "Consumer Defensive",
    );
    assert.equal(normalizePortfolioSector("Something Unmapped"), null);

    const watchlistWins = resolvePortfolioSector({
      watchlistSector: "Energy",
      providerSector: "Utilities",
      importSector: "Energy",
    });
    assert.equal(watchlistWins.sector, "Energy");
    assert.equal(watchlistWins.source, "watchlist");
    assert.equal(watchlistWins.conflict, true);

    const providerFallback = resolvePortfolioSector({
      providerSector: "pharma",
      importSector: "Technology",
    });
    assert.equal(providerFallback.sector, "Healthcare");
    assert.equal(providerFallback.source, "provider");
    assert.equal(providerFallback.conflict, true);

    const unknown = resolvePortfolioSector({
      importSector: "Conglomerate",
    });
    assert.equal(unknown.sector, null);
    assert.equal(unknown.source, "unknown");
    assert.equal(unknown.conflict, false);
  });

  it("bounds sector-crowding penalties and keeps the raw score in evidence", () => {
    assert.equal(
      sectorCrowdingPenalty({
        score: 80,
        currentSectorValue: 0,
        sectorCapValue: 10000,
      }),
      0,
    );
    assert.equal(
      sectorCrowdingPenalty({
        score: 80,
        currentSectorValue: 5000,
        sectorCapValue: 10000,
      }),
      2.5,
    );
    assert.equal(
      sectorCrowdingPenalty({
        score: 80,
        currentSectorValue: 999999,
        sectorCapValue: 10000,
      }),
      5,
    );
    assert.equal(
      allocationRankScore({
        adjustedScore: 80,
        confidence: 90,
        currentSectorValue: 5000,
        sectorCapValue: 10000,
      }),
      77.5,
    );
  });

  it("filters held tickers before capping candidates (backfill, no silent loss)", () => {
    const watchlist = [
      { ticker: "A.NS" },
      { ticker: "B.NS" },
      { ticker: "C.NS" },
      { ticker: "D.NS" },
    ];
    // B held: cap 2 must backfill to A,C (old slice-first order gave A only).
    const backfilled = selectNewCandidates({
      watchlist,
      existingTickers: new Set(["B.NS"]),
      maxCandidates: 2,
    });
    assert.deepEqual(
      backfilled.selected.map((e) => e.ticker),
      ["A.NS", "C.NS"],
    );
    assert.equal(backfilled.eligibleCount, 3);
    assert.equal(backfilled.truncatedCount, 1);
    // Case-insensitive held matching; zero cap truncates everything.
    const zeroCap = selectNewCandidates({
      watchlist,
      existingTickers: new Set(["b.ns"]),
      maxCandidates: 0,
    });
    assert.equal(zeroCap.selected.length, 0);
    assert.equal(zeroCap.truncatedCount, 3);
  });
});
