import { TransientProviderError } from "./providerErrors";

/** Avoid using a score that no longer reflects the current price/trend regime. */
const MAX_STALE_SCORE_AGE_MS = 5 * 24 * 60 * 60 * 1000;

export interface CachedScore<T> {
  value: T;
  computedAt: Date;
  dcfAssumptions: unknown;
}

export function hasCurrentScoringMethod(value: unknown): boolean {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const assumptions = value as Record<string, unknown>;
  return (
    typeof assumptions.discountRate === "number" &&
    assumptions.discountRateType === "cost_of_equity"
  );
}

export function shouldServeStaleScore(
  error: unknown,
  dcfAssumptions: unknown,
): boolean {
  return (
    error instanceof TransientProviderError &&
    hasCurrentScoringMethod(dcfAssumptions)
  );
}

export async function resolveScoreCache<TCached, TScore>(options: {
  cached: CachedScore<TCached> | null;
  now: number;
  ttlMs: number;
  maxStaleAgeMs?: number;
  compute: () => Promise<TScore>;
  persist: (score: TScore) => Promise<void>;
  mapCached: (cached: TCached) => TScore;
  mapStaleCached?: (cached: TCached) => TScore;
  onStale?: (error: unknown, cached: TCached) => void;
}): Promise<TScore> {
  const {
    cached,
    now,
    ttlMs,
    maxStaleAgeMs = MAX_STALE_SCORE_AGE_MS,
    compute,
    persist,
    mapCached,
    mapStaleCached,
    onStale,
  } = options;
  const cachedAgeMs = cached ? now - cached.computedAt.getTime() : Infinity;

  if (
    cached &&
    cachedAgeMs >= 0 &&
    cachedAgeMs < ttlMs &&
    hasCurrentScoringMethod(cached.dcfAssumptions)
  ) {
    return mapCached(cached.value);
  }

  let score: TScore;
  try {
    score = await compute();
  } catch (error) {
    if (
      cached &&
      cachedAgeMs >= 0 &&
      cachedAgeMs <= maxStaleAgeMs &&
      shouldServeStaleScore(error, cached.dcfAssumptions)
    ) {
      onStale?.(error, cached.value);
      return (mapStaleCached ?? mapCached)(cached.value);
    }
    throw error;
  }

  await persist(score);
  return score;
}
