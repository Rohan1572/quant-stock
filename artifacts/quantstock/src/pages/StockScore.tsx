import { Suspense, lazy, useState } from "react";
import { useParams, Link } from "wouter";
import {
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  Info,
  ChevronDown,
  ChevronUp,
  Activity,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import {
  useGetStockProfile,
  useGetStockScoreSummary,
  useGetStockScoreDetails,
  getStockScoreSummary,
} from "@workspace/api-client-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PositionCard } from "@/components/PositionCard";
import { useMarket } from "@/contexts/MarketContext";
import { formatCurrency } from "@/lib/formatCurrency";

const PriceChart = lazy(() =>
  import("@/components/chart/PriceChart").then((module) => ({
    default: module.PriceChart,
  })),
);

function getDefaultCurrency(market: "india" | "us"): string {
  return market === "india" ? "INR" : "USD";
}

function formatStockPrice(
  price: number | null | undefined,
  currency: string,
): string {
  if (price == null) return "N/A";
  return formatCurrency(price, currency);
}

function formatRecommendation(rec: string) {
  return rec
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function getRecommendationVariant(rec: string): "buy" | "sell" | "hold" {
  if (rec.includes("positive")) return "buy";
  if (rec.includes("negative")) return "sell";
  return "hold";
}

function getRecommendationColor(rec: string) {
  if (rec.includes("positive")) return "text-buy";
  if (rec.includes("negative")) return "text-sell";
  return "text-hold";
}

type ConfidenceBreakdown = {
  readonly dataCoverage: number;
  readonly metricDiversity: number;
  readonly dataQuality: number;
  readonly benchmarkQuality: number;
  readonly historyQuality: number;
};

const CONFIDENCE_COMPONENTS: {
  key: keyof ConfidenceBreakdown;
  label: string;
}[] = [
  { key: "dataCoverage", label: "Data" },
  { key: "metricDiversity", label: "Weight balance" },
  { key: "dataQuality", label: "Quality" },
  { key: "benchmarkQuality", label: "Benchmarks" },
  { key: "historyQuality", label: "History" },
];

// An opaque confidence number says nothing about *what* is uncertain.
function confidenceHelp(score: {
  confidenceBreakdown?: ConfidenceBreakdown;
  adjustedScore?: number;
  overallScore?: number;
}) {
  const b = score.confidenceBreakdown;
  if (!b) return "";
  const pct = (v: number) => Math.round(v * 100);
  const lines = CONFIDENCE_COMPONENTS.map(
    (c) => `${c.label}: ${pct(b[c.key])}%`,
  );
  if (
    typeof score.adjustedScore === "number" &&
    typeof score.overallScore === "number" &&
    Math.abs(score.adjustedScore - score.overallScore) >= 0.5
  ) {
    lines.push(
      `\nScore adjusted ${score.overallScore.toFixed(1)} → ${score.adjustedScore.toFixed(
        1,
      )} for uncertainty before deriving the recommendation.`,
    );
  }
  return lines.join("\n");
}

// Kept out of the JSX to avoid a nested ternary.
function scoreTextClass(score: number, muted = false): string {
  if (muted) return "text-muted-foreground";
  if (score >= 70) return "text-buy";
  if (score <= 40) return "text-sell";
  return "text-hold";
}

function categoryBarClass(value: number): string {
  if (value >= 70) return "bg-buy";
  if (value <= 40) return "bg-sell";
  return "bg-hold";
}

function ConfidenceBreakdownBar({
  breakdown,
}: {
  readonly breakdown: ConfidenceBreakdown;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="w-full mt-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex min-h-11 w-full items-center justify-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors sm:min-h-0 sm:text-[11px]"
      >
        What drives confidence
        {expanded ? (
          <ChevronUp className="w-3 h-3" />
        ) : (
          <ChevronDown className="w-3 h-3" />
        )}
      </button>
      {expanded && (
        <div className="space-y-1.5 mt-2">
          {CONFIDENCE_COMPONENTS.map(({ key, label }) => {
            const value = Math.max(0, Math.min(1, breakdown[key] ?? 0));
            return (
              <div key={key} className="flex items-center gap-2">
                <span className="text-[10px] text-muted-foreground w-20 text-left shrink-0">
                  {label}
                </span>
                <Progress value={value * 100} className="h-1.5 flex-1" />
                <span className="text-[10px] font-mono text-muted-foreground w-8 text-right">
                  {Math.round(value * 100)}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * The score dial: uncertainty band, point estimate, recommendation badge and
 * confidence. Split out of StockScore purely to keep that component's
 * complexity down; it reads `score` defensively because it renders before the
 * request resolves.
 */
function QuantScoreDial({
  score,
  isLoading,
}: Readonly<{
  score: Awaited<ReturnType<typeof getStockScoreSummary>> | undefined;
  isLoading: boolean;
}>) {
  if (isLoading) {
    return (
      <div className="flex flex-col items-center">
        <Skeleton className="w-32 h-32 rounded-full mb-4" />
        <Skeleton className="h-8 w-24 mb-2" />
        <Skeleton className="h-4 w-32" />
      </div>
    );
  }

  return (
    <>
      <div className="relative inline-flex items-center justify-center mb-4">
        <svg
          className="w-36 h-36 transform -rotate-90"
          aria-hidden="true"
          focusable="false"
        >
          <circle
            cx="72"
            cy="72"
            r="60"
            stroke="currentColor"
            strokeWidth="8"
            fill="transparent"
            className="text-muted/30"
          />
          {/* Uncertainty band, drawn behind the point estimate. */}
          {score?.scoreRange && (
            <circle
              cx="72"
              cy="72"
              r="60"
              stroke="currentColor"
              strokeWidth="8"
              fill="transparent"
              strokeDasharray={377}
              strokeDashoffset={377 - (377 * score.scoreRange.high) / 100}
              className="text-muted-foreground/40"
            />
          )}
          <circle
            cx="72"
            cy="72"
            r="60"
            stroke="currentColor"
            strokeWidth="8"
            fill="transparent"
            strokeDasharray={377}
            strokeDashoffset={377 - (377 * (score?.overallScore || 0)) / 100}
            className={getRecommendationColor(score?.recommendation || "hold")}
            strokeLinecap="round"
          />
        </svg>
        <div className="absolute flex flex-col items-center justify-center">
          <span className="text-5xl font-black font-mono tracking-tighter">
            {Math.round(score?.overallScore || 0)}
          </span>
          <span className="text-xs font-medium text-muted-foreground uppercase mt-1">
            / 100
          </span>
        </div>
      </div>

      {/* Indicative range; not a calibrated statistical interval. */}
      {score?.scoreRange && (
        <div className="text-xs font-mono text-muted-foreground mb-4">
          Indicative range {Math.round(score.scoreRange.low)}–
          {Math.round(score.scoreRange.high)}
        </div>
      )}

      <Badge
        variant={getRecommendationVariant(score?.recommendation || "hold")}
        className="text-lg px-4 py-1.5 font-bold uppercase tracking-widest shadow-sm"
      >
        {formatRecommendation(score?.recommendation || "hold")}
      </Badge>

      <div
        className="flex items-center gap-1.5 mt-4 text-sm font-medium text-muted-foreground bg-secondary/50 px-3 py-1.5 rounded-full"
        title={score ? confidenceHelp(score) : ""}
      >
        <Activity className="w-4 h-4" />
        {Math.round(score?.confidence || 0)}% confidence
        {score?.confidenceLevel && (
          <Badge
            variant="outline"
            className="ml-1 text-[10px] px-1.5 py-0 uppercase"
          >
            {score.confidenceLevel}
          </Badge>
        )}
      </div>

      {score && (
        <ConfidenceBreakdownBar breakdown={score.confidenceBreakdown} />
      )}
    </>
  );
}

export default function StockScore() {
  const { ticker } = useParams<{ ticker: string }>();
  const decodedTicker = decodeURIComponent(ticker).toUpperCase();
  const { market } = useMarket();

  type ChartRange = "1m" | "6m" | "1y" | "5y";

  const [chartRange, setChartRange] = useState<ChartRange>("1y");
  const [showDetails, setShowDetails] = useState(false);

  const {
    data: stock,
    isLoading: isStockLoading,
    isError: isStockError,
  } = useGetStockProfile(decodedTicker, {
    query: { queryKey: ["/api/stocks", decodedTicker, market] },
    request: { headers: { "X-Market": market } },
  });
  const {
    data: score,
    isLoading: isScoreLoading,
    isError: isScoreError,
  } = useGetStockScoreSummary(decodedTicker, {
    query: { queryKey: ["/api/stocks", decodedTicker, "score", market] },
    request: { headers: { "X-Market": market } },
  });
  const { data: details, isLoading: isDetailsLoading } =
    useGetStockScoreDetails(decodedTicker, {
      query: {
        enabled: showDetails,
        queryKey: ["/api/stocks", decodedTicker, "score", "details", market],
      },
      request: { headers: { "X-Market": market } },
    });

  if (isStockError || isScoreError) {
    return (
      <div className="flex-1 container max-w-5xl mx-auto px-3 py-8 sm:px-4 flex flex-col items-center justify-center text-center">
        <ShieldAlert className="w-16 h-16 text-destructive mb-4" />
        <h2 className="text-2xl font-bold mb-2">Ticker Not Found</h2>
        <p className="text-muted-foreground mb-6">
          Could not find scoring data for {decodedTicker}.
        </p>
        <Link href="/">
          <Button>Back to Search</Button>
        </Link>
      </div>
    );
  }

  const isLoading = isStockLoading || isScoreLoading;

  const quantScoreBody = <QuantScoreDial score={score} isLoading={isLoading} />;

  // Hoisted from a chained ternary that hid three distinct states.
  let categoryScoresBody: React.ReactNode;
  if (isLoading) {
    categoryScoresBody = (
      <div className="space-y-4">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i}>
            <div className="flex justify-between mb-1">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-8" />
            </div>
            <Skeleton className="h-2 w-full" />
          </div>
        ))}
      </div>
    );
  } else if (score?.categoryScores) {
    categoryScoresBody = (
      <div className="space-y-5">
        {Object.entries(score.categoryScores).map(([key, value]) => {
          // format camelCase to Title Case
          const label = key
            .replace(/([A-Z])/g, " $1")
            .replace(/^./, (str) => str.toUpperCase());
          return (
            <div key={key}>
              <div className="flex justify-between items-center mb-1.5">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-sm font-mono font-bold">
                  {Math.round(value)}
                </span>
              </div>
              <Progress
                value={value}
                indicatorColor={categoryBarClass(value)}
                className="h-2 bg-secondary"
              />
            </div>
          );
        })}
      </div>
    );
  } else {
    categoryScoresBody = null;
  }

  return (
    <div className="flex-1 w-full bg-background">
      <div className="container max-w-5xl mx-auto px-3 py-5 sm:px-4 sm:py-8">
        {/* Header Section */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
          <div className="space-y-1">
            <Link
              href="/"
              className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
            >
              <ArrowLeft className="w-4 h-4 mr-1" /> Back to Terminal
            </Link>
            {isLoading ? (
              <>
                <Skeleton className="h-10 w-64 mb-2" />
                <Skeleton className="h-5 w-48" />
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="break-all text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight font-mono">
                    {stock?.ticker}
                  </h1>
                  <Badge variant="outline" className="text-sm">
                    {stock?.currency || getDefaultCurrency(market)}
                  </Badge>
                </div>
                <h2 className="text-lg md:text-xl text-muted-foreground font-medium">
                  {stock?.companyName}
                </h2>
                <div className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                  <span>{stock?.sector}</span>
                  {stock?.industry && (
                    <>
                      <span>•</span>
                      <span>{stock?.industry}</span>
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="flex w-full flex-col items-start p-4 bg-card rounded-xl border shadow-sm mt-4 md:mt-0 md:w-auto md:min-w-[200px] md:items-end">
            <span className="text-sm font-medium text-muted-foreground mb-1 uppercase tracking-wider">
              Current Price
            </span>
            {isLoading ? (
              <Skeleton className="h-8 w-32" />
            ) : (
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold font-mono">
                  {formatStockPrice(
                    stock?.price,
                    stock?.currency || getDefaultCurrency(market),
                  )}
                </span>
                {stock?.changePercent != null && (
                  <span
                    className={`text-sm font-medium flex items-center ${stock.changePercent >= 0 ? "text-buy" : "text-sell"}`}
                  >
                    {stock.changePercent >= 0 ? (
                      <TrendingUp className="w-3 h-3 mr-1" />
                    ) : (
                      <TrendingDown className="w-3 h-3 mr-1" />
                    )}
                    {Math.abs(stock.changePercent).toFixed(2)}%
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Main Score Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
          {/* Top Level Recommendation */}
          <Card className="lg:col-span-1 bg-card border-2 shadow-sm overflow-hidden flex flex-col">
            <div className="h-2 w-full bg-gradient-to-r from-primary to-blue-500" />
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">
                Quant Score
              </CardTitle>
            </CardHeader>
            <CardContent className="flex-1 flex flex-col justify-center items-center text-center pb-8 pt-4">
              {quantScoreBody}
            </CardContent>
          </Card>

          <Card className="lg:col-span-1 shadow-sm">
            <CardHeader>
              <CardTitle>Category Scores</CardTitle>
              <CardDescription>Relative to sector peers</CardDescription>
            </CardHeader>
            <CardContent>{categoryScoresBody}</CardContent>
          </Card>
          <Card className="lg:col-span-2 shadow-sm">
            <CardHeader className="flex flex-col gap-3 pb-2 border-b sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Price History</CardTitle>
              </div>
              <Tabs
                value={chartRange}
                onValueChange={(v) => setChartRange(v as ChartRange)}
                className="w-full sm:w-auto"
                aria-label="Chart time range"
              >
                <TabsList className="grid h-11 w-full grid-cols-4 sm:h-8">
                  <TabsTrigger
                    value="1m"
                    className="min-h-9 text-xs px-2 sm:min-h-0"
                  >
                    1M
                  </TabsTrigger>
                  <TabsTrigger
                    value="6m"
                    className="min-h-9 text-xs px-2 sm:min-h-0"
                  >
                    6M
                  </TabsTrigger>
                  <TabsTrigger
                    value="1y"
                    className="min-h-9 text-xs px-2 sm:min-h-0"
                  >
                    1Y
                  </TabsTrigger>
                  <TabsTrigger
                    value="5y"
                    className="min-h-9 text-xs px-2 sm:min-h-0"
                  >
                    5Y
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="pt-4 sm:pt-6 px-2 sm:px-6">
              <Suspense
                fallback={
                  <div className="w-full h-[300px] rounded-xl border bg-muted/20 p-4">
                    <Skeleton className="h-full w-full" />
                  </div>
                }
              >
                <PriceChart
                  ticker={decodedTicker}
                  range={chartRange}
                  currency={stock?.currency || getDefaultCurrency(market)}
                />
              </Suspense>
            </CardContent>
          </Card>
        </div>

        {/* Analysis Summary */}
        <Card className="lg:col-span-2 shadow-sm mb-8">
          <CardHeader>
            <CardTitle>Analysis Summary</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-4">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (
              <div className="space-y-6">
                {score?.fairValueEstimate != null && stock?.price != null && (
                  <div className="flex flex-col gap-3 rounded-xl border bg-secondary/30 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-sm font-medium text-muted-foreground mb-1">
                        DCF Fair Value Estimate
                      </div>
                      <div className="text-2xl font-bold font-mono">
                        {formatCurrency(
                          score.fairValueEstimate,
                          stock.currency || getDefaultCurrency(market),
                        )}
                      </div>
                    </div>
                    <div className="sm:text-right">
                      <div className="text-sm font-medium text-muted-foreground mb-1">
                        Upside / Downside
                      </div>
                      {(() => {
                        const upside =
                          ((score.fairValueEstimate - stock.price) /
                            stock.price) *
                          100;
                        return (
                          <div
                            className={`text-xl font-bold flex items-center sm:justify-end ${
                              upside >= 0 ? "text-buy" : "text-sell"
                            }`}
                          >
                            {upside >= 0 ? (
                              <TrendingUp className="w-5 h-5 mr-1" />
                            ) : (
                              <TrendingDown className="w-5 h-5 mr-1" />
                            )}
                            {upside >= 0 ? "+" : ""}
                            {upside.toFixed(1)}%
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <h4 className="text-sm font-bold uppercase tracking-wider text-buy flex items-center mb-3">
                      <CheckCircle2 className="w-4 h-4 mr-1.5" /> Key Drivers
                    </h4>
                    <ul className="space-y-2">
                      {score?.explanation.reasons.map((reason) => (
                        <li
                          key={`reason-${reason}`}
                          className="text-sm flex items-start"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-buy mt-1.5 mr-2 shrink-0" />
                          <span className="text-foreground/90 leading-tight">
                            {reason}
                          </span>
                        </li>
                      ))}
                      {score?.explanation.reasons.length === 0 && (
                        <li className="text-sm text-muted-foreground italic">
                          No strong positive drivers detected.
                        </li>
                      )}
                    </ul>
                  </div>
                  <div>
                    <h4 className="text-sm font-bold uppercase tracking-wider text-sell flex items-center mb-3">
                      <AlertTriangle className="w-4 h-4 mr-1.5" /> Risk Factors
                    </h4>
                    <ul className="space-y-2">
                      {score?.explanation.risks.map((risk) => (
                        <li
                          key={`risk-${risk}`}
                          className="text-sm flex items-start"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-sell mt-1.5 mr-2 shrink-0" />
                          <span className="text-foreground/90 leading-tight">
                            {risk}
                          </span>
                        </li>
                      ))}
                      {score?.riskFlags.map((flag) => (
                        <li
                          key={`flag-${flag}`}
                          className="text-sm flex items-start"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-destructive mt-1.5 mr-2 shrink-0" />
                          <span className="text-foreground/90 font-medium leading-tight">
                            {flag}
                          </span>
                        </li>
                      ))}
                      {score?.explanation.risks.length === 0 &&
                        score?.riskFlags.length === 0 && (
                          <li className="text-sm text-muted-foreground italic">
                            No significant risks detected.
                          </li>
                        )}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* My Position */}
        {!isLoading && stock?.price != null && score?.adjustedScore != null && (
          <div className="mb-8">
            <PositionCard
              ticker={decodedTicker}
              currentPrice={stock.price}
              currency={stock.currency || getDefaultCurrency(market)}
              market={market}
              // The confidence-adjusted score, matching what drives the
              // recommendation. Using the raw score here let this card advise
              // "add to position" while the badge above said "hold".
              score={score.adjustedScore}
            />
          </div>
        )}

        {/* Drill Down Details */}
        <div className="mb-12">
          <Button
            variant="outline"
            className="w-full min-h-12 py-3 text-base font-medium shadow-sm hover:bg-secondary/50 border-dashed sm:py-6"
            onClick={() => setShowDetails(!showDetails)}
            data-testid="button-toggle-details"
          >
            {showDetails ? (
              <>
                <ChevronUp className="w-5 h-5 mr-2" /> Hide Technical Details
              </>
            ) : (
              <>
                <ChevronDown className="w-5 h-5 mr-2" /> See the Numbers (Drill
                Down)
              </>
            )}
          </Button>

          {showDetails && (
            <div className="mt-6 animate-in fade-in slide-in-from-top-4 duration-300">
              {isDetailsLoading ? (
                <Card>
                  <CardContent className="p-8 flex items-center justify-center">
                    <Skeleton className="h-8 w-8 rounded-full mr-4" />
                    <span className="text-muted-foreground font-medium">
                      Loading raw metrics...
                    </span>
                  </CardContent>
                </Card>
              ) : null}
              {!isDetailsLoading && details && (
                <div className="space-y-6">
                  {/* DCF Assumptions */}
                  <Card className="bg-secondary/20 border-primary/20">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-lg flex items-center">
                        <Info className="w-5 h-5 mr-2 text-primary" /> DCF Model
                        Assumptions
                      </CardTitle>
                      <CardDescription>
                        Illustrative equity DCF using Yahoo FCF and revenue
                        growth as a proxy; estimate is omitted for financial
                        services and is not a calibrated valuation.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="p-4 bg-card rounded-lg border shadow-sm">
                          <div className="text-sm text-muted-foreground mb-1">
                            {details.dcfAssumptions.discountRateType ===
                            "legacy_wacc"
                              ? "Legacy WACC (cached)"
                              : "Cost of Equity"}
                          </div>
                          <div className="text-xl font-bold font-mono">
                            {(
                              details.dcfAssumptions.discountRate * 100
                            ).toFixed(1)}
                            %
                          </div>
                          {/* CAPM build-up, so the discount rate is auditable. */}
                          <div className="text-[10px] text-muted-foreground/70 mt-1">
                            CAPM:{" "}
                            {(
                              (details.dcfAssumptions.riskFreeRate ?? 0) * 100
                            ).toFixed(1)}
                            % rf
                            {details.dcfAssumptions.beta != null &&
                              ` + ${details.dcfAssumptions.beta}β`}
                            {details.dcfAssumptions.equityRiskPremium != null &&
                              ` + ${(details.dcfAssumptions.equityRiskPremium * 100).toFixed(1)}% ERP`}
                          </div>
                        </div>
                        <div className="p-4 bg-card rounded-lg border shadow-sm">
                          <div className="text-sm text-muted-foreground mb-1">
                            Terminal Growth Rate
                          </div>
                          <div className="text-xl font-bold font-mono">
                            {(
                              details.dcfAssumptions.terminalGrowthRate * 100
                            ).toFixed(1)}
                            %
                          </div>
                        </div>
                        <div className="p-4 bg-card rounded-lg border shadow-sm">
                          <div className="text-sm text-muted-foreground mb-1">
                            Projection Period
                          </div>
                          <div className="text-xl font-bold font-mono">
                            {details.dcfAssumptions.projectionYears} Years
                          </div>
                          {details.dcfAssumptions.initialGrowthRate != null && (
                            <div className="text-[10px] text-muted-foreground/70 mt-1">
                              Revenue-growth proxy fades{" "}
                              {(
                                details.dcfAssumptions.initialGrowthRate * 100
                              ).toFixed(1)}
                              % →{" "}
                              {(
                                details.dcfAssumptions.terminalGrowthRate * 100
                              ).toFixed(1)}
                              %
                            </div>
                          )}
                        </div>
                        <p className="text-xs text-center text-muted-foreground mb-8">
                          Market data from Yahoo Finance is unofficial and may
                          be delayed or incomplete.
                        </p>
                      </div>
                    </CardContent>
                  </Card>

                  {/* Categories Detail Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {details.categories.map((category) => (
                      <Card
                        key={category.category}
                        className="shadow-sm overflow-hidden"
                      >
                        <div className="bg-secondary/40 p-4 border-b flex items-center justify-between">
                          <div className="flex items-center gap-3 flex-wrap">
                            <h3 className="font-bold text-lg">
                              {category.category}
                            </h3>
                            <Badge
                              variant="outline"
                              className="text-xs bg-background"
                            >
                              Weight: {(category.weight * 100).toFixed(0)}%
                            </Badge>
                            {/* How much of this category had data, and its uncertainty. */}
                            <Badge
                              variant="outline"
                              className="text-xs bg-background"
                              title="Share of this category's intended metrics that had usable data. Low coverage shrinks the score toward neutral."
                            >
                              {Math.round(category.coverage * 100)}% data
                            </Badge>
                            <Badge
                              variant="outline"
                              className="text-xs bg-background"
                            >
                              ±{Math.round(category.volatility)}
                            </Badge>
                          </div>
                          <div className="text-xl font-black font-mono">
                            {Math.round(category.score)}
                          </div>
                        </div>
                        <CardContent className="p-0">
                          <div className="divide-y divide-border/50">
                            {category.metrics.map((metric) => (
                              <div
                                key={metric.key}
                                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between transition-colors ${
                                  metric.available && metric.meaningful
                                    ? "hover:bg-muted/30"
                                    : "bg-muted/20"
                                }`}
                              >
                                <div className="mb-2 sm:mb-0">
                                  <div className="font-medium text-sm flex items-center gap-2">
                                    {metric.label}
                                    {metric.available && !metric.meaningful && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1.5 py-0 text-destructive"
                                      >
                                        Excluded — not meaningful
                                      </Badge>
                                    )}
                                    {!metric.available && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1.5 py-0 text-muted-foreground"
                                      >
                                        No data
                                      </Badge>
                                    )}
                                  </div>
                                  {metric.sectorBenchmark != null && (
                                    <div className="text-xs text-muted-foreground mt-0.5">
                                      Sector Avg:{" "}
                                      {metric.sectorBenchmark.toFixed(2)}
                                    </div>
                                  )}
                                  <div className="text-[10px] text-muted-foreground/70 mt-0.5">
                                    Weight in category:{" "}
                                    {(metric.weight * 100).toFixed(0)}%
                                  </div>
                                </div>
                                <div className="flex items-center justify-between sm:justify-end gap-6 sm:w-1/2">
                                  <div className="text-right">
                                    <div className="text-xs text-muted-foreground uppercase mb-0.5 tracking-wider">
                                      Value
                                    </div>
                                    <div className="font-mono text-sm font-bold">
                                      {metric.value != null
                                        ? metric.value.toFixed(2)
                                        : "N/A"}
                                    </div>
                                  </div>
                                  <div className="text-right w-16">
                                    <div className="text-xs text-muted-foreground uppercase mb-0.5 tracking-wider">
                                      Score
                                    </div>
                                    <div
                                      className={`font-mono text-sm font-bold ${scoreTextClass(
                                        metric.score,
                                        !metric.available || !metric.meaningful,
                                      )}`}
                                    >
                                      {metric.available && metric.meaningful
                                        ? Math.round(metric.score)
                                        : "—"}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
