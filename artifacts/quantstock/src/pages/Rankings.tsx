import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  Trophy,
  RefreshCw,
  Clock,
  TrendingUp,
  TrendingDown,
  Minus,
  ChevronRight,
  AlertCircle,
  Search,
  X,
} from "lucide-react";
import {
  useListRankings,
  useRefreshRankings,
  getListRankingsQueryKey,
} from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarket } from "@/contexts/MarketContext";

// ── Helpers ──────────────────────────────────────────────────────────────────

function formatRecommendation(rec: string) {
  return rec
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function getRecSentiment(rec: string): "buy" | "hold" | "sell" {
  if (rec.includes("positive")) return "buy";
  if (rec.includes("negative")) return "sell";
  return "hold";
}

function scoreColor(score: number) {
  if (score >= 70) return "bg-buy";
  if (score <= 40) return "bg-sell";
  return "bg-hold";
}

function scoreTextColor(score: number) {
  if (score >= 70) return "text-buy";
  if (score <= 40) return "text-sell";
  return "text-hold";
}

function getExchangeLabel(ticker: string, market: "india" | "us"): string {
  if (market === "us") return "US";
  return ticker.endsWith(".BO") ? "BSE" : "NSE";
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatNextRefresh(iso: string | null | undefined): string {
  if (!iso) return "";
  const diffMs = new Date(iso).getTime() - Date.now();
  if (diffMs <= 0) return "now";
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `in ${mins}m`;
  return `in ${Math.ceil(mins / 60)}h`;
}

// ── Row skeleton ─────────────────────────────────────────────────────────────
function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-3 py-3 border-b last:border-0 sm:gap-4 sm:px-4">
      <Skeleton className="w-8 h-4 shrink-0" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-2 w-full max-w-40 sm:hidden" />
      </div>
      <Skeleton className="h-6 w-16 rounded-full" />
      <div className="w-32 hidden md:block space-y-1">
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-3 w-8" />
      </div>
      <Skeleton className="h-6 w-20 rounded-md hidden sm:block" />
    </div>
  );
}

// ── All sectors from the watchlist ───────────────────────────────────────────
const ALL_SECTORS = [
  "Financial Services",
  "Technology",
  "Energy",
  "Utilities",
  "Industrials",
  "Consumer Defensive",
  "Consumer Cyclical",
  "Healthcare",
  "Basic Materials",
  "Communication Services",
  "Real Estate",
];

// ── Main component ────────────────────────────────────────────────────────────
const CONFIDENCE_LEVEL_CLASS: Record<string, string> = {
  low: "text-destructive",
  high: "text-buy",
  moderate: "text-muted-foreground/70",
};

function refreshButtonLabel(
  isRefreshing: boolean,
  isTriggering: boolean,
  cooldownMsg: string | null,
): string {
  if (isRefreshing) return "Refreshing…";
  if (isTriggering) return "Starting…";
  return cooldownMsg ?? "Refresh Scores";
}

export default function Rankings() {
  const { market } = useMarket();
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSector, setActiveSector] = useState<string | null>(null);

  const rankingsParams = { market };
  const { data, isLoading, refetch } = useListRankings(rankingsParams, {
    query: {
      queryKey: getListRankingsQueryKey(rankingsParams),
      staleTime: 0,
      refetchInterval: (q) => (q.state.data?.isRefreshing ? 5_000 : false),
    },
  });
  const { mutate: triggerRefresh, isPending: isTriggering } =
    useRefreshRankings();

  const [cooldownMsg, setCooldownMsg] = useState<string | null>(null);
  const [autoTriggeredMarket, setAutoTriggeredMarket] = useState<
    typeof market | null
  >(null);

  // Auto-start scoring on first load if no full refresh has ever completed
  useEffect(() => {
    if (isLoading || autoTriggeredMarket === market) return;
    if (!data?.lastRefreshedAt && !data?.isRefreshing) {
      setAutoTriggeredMarket(market);
      triggerRefresh(
        { params: rankingsParams },
        { onSuccess: () => refetch() },
      );
    }
  }, [
    isLoading,
    market,
    autoTriggeredMarket,
    data?.lastRefreshedAt,
    data?.isRefreshing,
  ]);

  // Clear cooldown message once nextRefreshAt passes
  useEffect(() => {
    if (!data?.nextRefreshAt) {
      setCooldownMsg(null);
      return;
    }
    const ms = new Date(data.nextRefreshAt).getTime() - Date.now();
    if (ms <= 0) {
      setCooldownMsg(null);
      return;
    }
    setCooldownMsg(`Available ${formatNextRefresh(data.nextRefreshAt)}`);
    const t = setTimeout(() => setCooldownMsg(null), ms);
    return () => clearTimeout(t);
  }, [data?.nextRefreshAt]);

  const isRefreshing = data?.isRefreshing ?? false;
  const canRefresh = !isRefreshing && !isTriggering && !cooldownMsg;

  function handleRefresh() {
    triggerRefresh(
      { params: rankingsParams },
      {
        onSuccess(result) {
          if (result.status === "rate_limited") {
            const next = result.nextRefreshAt
              ? formatNextRefresh(result.nextRefreshAt)
              : "soon";
            setCooldownMsg(`Available ${next}`);
            void refetch();
          } else {
            void refetch();
          }
        },
      },
    );
  }

  const allItems = data?.items ?? [];
  const total = data?.total ?? (market === "india" ? 100 : 25);
  const scored = data?.scored ?? 0;
  const progressPct = total > 0 ? Math.round((scored / total) * 100) : 0;

  // Client-side filter
  const q = searchQuery.trim().toLowerCase();
  const items = allItems.filter((item) => {
    const matchesSearch =
      !q ||
      item.ticker.toLowerCase().includes(q) ||
      item.companyName.toLowerCase().includes(q);
    const matchesSector = !activeSector || item.sector === activeSector;
    return matchesSearch && matchesSector;
  });

  return (
    <div className="flex-1 w-full bg-background">
      <div className="container max-w-5xl mx-auto px-3 py-5 sm:px-4 sm:py-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Trophy className="w-6 h-6 text-primary" />
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                {market === "india" ? "Top Indian Stocks" : "Top US Stocks"}
              </h1>
            </div>
            <p className="text-muted-foreground text-sm max-w-lg">
              {market === "india"
                ? `${total} NSE/BSE large and mid-cap stocks`
                : `${total} curated US large-cap stocks`}{" "}
              ranked by the QuantStock algorithm — valuation, profitability,
              growth, risk, and momentum.
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 shrink-0 sm:items-end">
            <Button
              onClick={handleRefresh}
              disabled={!canRefresh}
              variant={isRefreshing ? "secondary" : "default"}
              className="gap-2"
            >
              <RefreshCw
                className={`w-4 h-4 ${isRefreshing || isTriggering ? "animate-spin" : ""}`}
              />
              {refreshButtonLabel(isRefreshing, isTriggering, cooldownMsg)}
            </Button>
            {data?.lastRefreshedAt && (
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <Clock className="w-3 h-3" />
                Last refreshed {formatRelativeTime(data.lastRefreshedAt)}
                {data.nextRefreshAt && !isRefreshing && (
                  <span>· Next {formatNextRefresh(data.nextRefreshAt)}</span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Search + sector filter */}
        {!isLoading && allItems.length > 0 && (
          <div className="mb-6 space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by ticker or company…"
                aria-label="Filter rankings by ticker or company"
                enterKeyHint="search"
                className="w-full h-11 sm:h-9 pl-9 pr-11 rounded-md border border-input bg-background text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-ring font-mono"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear filter"
                  className="absolute right-1 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground sm:min-h-0 sm:min-w-0"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <fieldset className="scroll-thin -mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
              <legend className="sr-only">Filter by sector</legend>
              <button
                type="button"
                aria-pressed={!activeSector}
                onClick={() => setActiveSector(null)}
                className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:py-1 ${!activeSector ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}
              >
                All sectors
              </button>
              {ALL_SECTORS.map((s) => (
                <button
                  type="button"
                  key={s}
                  aria-pressed={activeSector === s}
                  onClick={() => setActiveSector(activeSector === s ? null : s)}
                  className={`min-h-11 shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:py-1 ${activeSector === s ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}
                >
                  {s}
                </button>
              ))}
            </fieldset>
          </div>
        )}

        {/* Scoring progress banner */}
        {!isLoading && scored < total && (
          <Card
            className={`mb-6 border-dashed ${isRefreshing ? "border-primary/40 bg-primary/5" : "bg-secondary/30"}`}
          >
            <CardContent className="py-4 px-5">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {isRefreshing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin text-primary" />{" "}
                      Scoring in progress…
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-muted-foreground" />{" "}
                      Scores not yet loaded
                    </>
                  )}
                </div>
                <span className="text-sm font-mono font-bold text-muted-foreground">
                  {scored} / {total}
                </span>
              </div>
              <Progress
                value={progressPct}
                indicatorColor="bg-primary"
                className="h-1.5 bg-secondary"
              />
              {!isRefreshing && scored === 0 && (
                <p className="text-xs text-muted-foreground mt-2">
                  Hit <strong>Refresh Scores</strong> to score all {total}{" "}
                  stocks. Takes 2–3 minutes.
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Table */}
        <Card className="shadow-sm overflow-hidden">
          <CardHeader className="border-b pb-3 pt-4 px-5">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">
                {scored > 0 ? `${scored} stocks ranked` : "No scores yet"}
              </CardTitle>
              <CardDescription className="text-xs">
                Refreshes are rate-limited to once per hour
              </CardDescription>
            </div>
          </CardHeader>

          {/* Column headers */}
          <div className="hidden sm:grid grid-cols-[3rem_1fr_7rem_9rem_6rem_4rem] gap-2 px-4 py-2 border-b bg-secondary/30 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <span className="text-center">#</span>
            <span>Stock</span>
            <span className="text-center">Rating</span>
            <span>Score</span>
            <span>Scored</span>
            <span />
          </div>

          {isLoading ? (
            <div>
              {Array.from({ length: 12 }).map((_, i) => (
                <RowSkeleton key={i} />
              ))}
            </div>
          ) : null}
          {!isLoading && items.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center px-4">
              <Trophy className="w-12 h-12 text-muted-foreground/40 mb-4" />
              <p className="font-medium text-muted-foreground">
                No scores computed yet.
              </p>
              <p className="text-sm text-muted-foreground/70 mt-1 max-w-xs">
                Click <strong>Refresh Scores</strong> above to kick off the
                ranking engine. It scores all {total} stocks and takes 2–3
                minutes.
              </p>
            </div>
          )}
          {!isLoading && items.length > 0 && (
            <div>
              {items.map((item) => {
                const sentiment = getRecSentiment(item.recommendation);
                return (
                  <Link
                    key={item.ticker}
                    href={`/stocks/${encodeURIComponent(item.ticker)}?market=${market}`}
                  >
                    <div className="grid grid-cols-[2.5rem_1fr_auto] sm:grid-cols-[3rem_1fr_7rem_9rem_6rem_4rem] gap-2 px-3 py-3 sm:px-4 border-b last:border-0 items-center hover:bg-secondary/40 transition-colors cursor-pointer group">
                      {/* Rank */}
                      <div
                        className={`text-center font-mono font-bold text-sm ${
                          item.rank <= 3
                            ? "text-primary"
                            : "text-muted-foreground"
                        }`}
                      >
                        {item.rank <= 3 ? (
                          <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-primary/10 text-primary font-black">
                            {item.rank}
                          </span>
                        ) : (
                          item.rank
                        )}
                      </div>

                      {/* Company */}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-sm truncate">
                            {item.ticker.replace(".NS", "").replace(".BO", "")}
                          </span>
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0 shrink-0"
                          >
                            {getExchangeLabel(item.ticker, market)}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {item.companyName}
                        </div>
                        {item.sector && (
                          <div className="truncate text-[11px] text-muted-foreground/70">
                            {item.sector}
                          </div>
                        )}
                        {/* Score essentials stay visible on mobile (full bar is
                            sm+); nothing is hidden, it just re-flows. */}
                        <div className="mt-1.5 flex items-center gap-2 sm:hidden">
                          <Progress
                            value={item.adjustedScore}
                            indicatorColor={scoreColor(item.adjustedScore)}
                            className="h-1.5 flex-1 bg-secondary"
                            aria-label={`Score ${Math.round(item.adjustedScore)} of 100`}
                          />
                          <span
                            className={`font-mono text-xs font-bold ${scoreTextColor(item.adjustedScore)}`}
                          >
                            {Math.round(item.adjustedScore)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-1.5 text-[11px] text-muted-foreground sm:hidden">
                          <span>Conf {Math.round(item.confidence)}%</span>
                          {item.confidenceLevel && (
                            <span
                              className={`uppercase ${CONFIDENCE_LEVEL_CLASS[item.confidenceLevel] ?? CONFIDENCE_LEVEL_CLASS.moderate}`}
                            >
                              {item.confidenceLevel}
                            </span>
                          )}
                          <span className="font-mono">
                            · {formatRelativeTime(item.computedAt)}
                          </span>
                          {item.scoreRange && (
                            <span className="font-mono">
                              ({Math.round(item.scoreRange.low)}–
                              {Math.round(item.scoreRange.high)})
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Recommendation badge */}
                      <div className="flex justify-center sm:justify-center col-span-1 sm:col-span-1">
                        <Badge
                          variant={sentiment}
                          className="text-xs px-2.5 py-0.5 font-bold uppercase tracking-wide flex items-center gap-1"
                        >
                          {sentiment === "buy" && (
                            <TrendingUp className="w-3 h-3" />
                          )}
                          {sentiment === "sell" && (
                            <TrendingDown className="w-3 h-3" />
                          )}
                          {sentiment === "hold" && (
                            <Minus className="w-3 h-3" />
                          )}
                          <span>
                            {formatRecommendation(item.recommendation)}
                          </span>
                        </Badge>
                      </div>

                      {/* Score bar (compact version shown inline on mobile) */}
                      <div className="hidden sm:block">
                        <div className="flex items-center gap-2">
                          <Progress
                            value={item.adjustedScore}
                            indicatorColor={scoreColor(item.adjustedScore)}
                            className="h-2 flex-1 bg-secondary"
                          />
                          <span
                            className={`font-mono font-bold text-sm w-7 shrink-0 text-right ${scoreTextColor(item.adjustedScore)}`}
                          >
                            {Math.round(item.adjustedScore)}
                          </span>
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1.5">
                          <span>Confidence {Math.round(item.confidence)}%</span>
                          <span>Raw {Math.round(item.overallScore)}</span>
                          {/* The band stops a 1-point gap reading as meaningful. */}
                          {item.scoreRange && (
                            <span
                              className="font-mono"
                              title="Indicative model-uncertainty range around the raw score; not statistically calibrated"
                            >
                              ({Math.round(item.scoreRange.low)}–
                              {Math.round(item.scoreRange.high)})
                            </span>
                          )}
                          {item.confidenceLevel && (
                            <span
                              className={`uppercase ${CONFIDENCE_LEVEL_CLASS[item.confidenceLevel] ?? CONFIDENCE_LEVEL_CLASS.moderate}`}
                            >
                              {item.confidenceLevel}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Scored — per-stock freshness, no DevTools needed */}
                      <div className="hidden sm:block text-center text-xs text-muted-foreground font-mono w-full shrink-0">
                        {formatRelativeTime(item.computedAt)}
                      </div>
                      {/* Arrow */}
                      <div className="hidden sm:flex justify-end">
                        <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>

        <p className="text-xs text-muted-foreground text-center mt-6">
          Rankings are computed from live market data via Yahoo Finance
          (unofficial API — no SLA). Data is for informational purposes only and
          not investment advice.
        </p>
      </div>
    </div>
  );
}
