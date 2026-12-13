import { getProfile, getScore, searchTickers } from "./engine";
import { getMarketWatchlistEntry, getWatchlist } from "./watchlists";
import type { PortfolioDataProvider } from "./portfolio";

/**
 * Production portfolio data provider (Yahoo via the scoring engine).
 *
 * Kept in its own module with STATIC engine imports on purpose: the route
 * imports this module, restoring the exact module graph esbuild handled
 * correctly before. `portfolio.ts` itself stays engine-free (type-only
 * imports) so unit tests can import it with an injected fake provider
 * without initialising the database/Yahoo stack at module load — CI's test
 * job has no DATABASE_URL, and `lib/db` runs migrations at import time.
 *
 * A dynamic `import("./engine")` inside `portfolio.ts` was tried first and
 * broke the minified bundle (esbuild emitted the engine chunk lazily but
 * app initialization ran before it, crashing in generated Zod schemas).
 */
export const defaultPortfolioDataProvider: PortfolioDataProvider = {
  getProfile: (ticker, market) => getProfile(ticker, market),
  getScore: (ticker, market) => getScore(ticker, market),
  searchTickers: (query, market) => searchTickers(query, market),
  getWatchlist: (market) => getWatchlist(market),
  getWatchlistEntry: (ticker, market) =>
    getMarketWatchlistEntry(market, ticker),
};
