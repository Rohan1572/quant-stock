import { Fragment, useRef, useState } from "react";
import { Link } from "wouter";
import {
  BriefcaseBusiness,
  ChevronDown,
  ChevronUp,
  Download,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMarket } from "@/contexts/MarketContext";
import { formatCurrency } from "@/lib/formatCurrency";
import {
  parsePortfolioFile,
  type ParsedPortfolioHolding,
} from "@/lib/portfolioParser";

/** Score evidence attached to an analysis action (see PortfolioAction in
 * the OpenAPI spec). All fields optional: legacy analysis rows have none. */
interface ActionEvidence {
  adjustedScore?: number;
  overallScore?: number;
  confidence?: number;
  dataCoverage?: number;
  categoryScores?: Record<string, number>;
  scoreRange?: { low: number; high: number };
  price?: number;
  avgCost?: number | null;
  pnlPct?: number | null;
  pnlValue?: number | null;
  bookedPnlValue?: number | null;
  explanation?: { reasons: string[]; risks: string[] };
  riskFlags?: string[];
  topFactors?: Array<{ factor: string; direction: string; weight: number }>;
  sector?: string | null;
  sectorSource?: string;
  sectorConflict?: boolean;
  scoringModelVersion?: string;
  benchmarkVersion?: string;
  benchmarkSource?: string;
  scoreComputedAt?: string | Date;
}

interface AnalysisAction extends ActionEvidence {
  ticker: string;
  side: string;
  quantity: number;
  estimatedValue: number;
  currentWeight?: number;
  targetWeight?: number;
  reasonCodes?: string[];
  rationale: string;
}

const CATEGORY_LABELS: Array<[string, string]> = [
  ["valuation", "Valuation"],
  ["financialHealth", "Financial health"],
  ["profitability", "Profitability"],
  ["growth", "Growth"],
  ["risk", "Risk"],
  ["momentum", "Momentum"],
];

/** Same thresholds as the score dial on the stock page (>=70 buy, <=40 sell). */
function scoreTextClass(score: number): string {
  if (score >= 70) return "text-buy";
  if (score <= 40) return "text-sell";
  return "text-hold";
}

function categoryBarClass(value: number): string {
  if (value >= 70) return "bg-buy";
  if (value <= 40) return "bg-sell";
  return "bg-hold";
}

function formatSignedPct(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}%`;
}

function formatMoney(amount: number | undefined, currency: string): string {
  if (amount == null || !Number.isFinite(amount)) return "—";
  return formatCurrency(amount, currency);
}

function formatSignedMoney(
  amount: number | null | undefined,
  currency: string,
): string {
  if (amount == null || !Number.isFinite(amount)) return "—";
  const formatted = formatCurrency(Math.abs(amount), currency);
  if (amount > 0) return `+${formatted}`;
  if (amount < 0) return `−${formatted}`;
  return formatted;
}

/** Badge variant for an action side (buy/sell/hold), kept out of JSX. */
function sideBadgeVariant(side: string): "buy" | "sell" | "hold" {
  if (side === "buy") return "buy";
  if (side === "sell") return "sell";
  return "hold";
}

/** Expandable "why" detail for one recommendation row. */
function ActionEvidenceDetail({
  action,
}: Readonly<{ action: AnalysisAction }>) {
  const currency =
    action.ticker.endsWith(".NS") || action.ticker.endsWith(".BO")
      ? "INR"
      : "USD";
  const categories = CATEGORY_LABELS.filter(
    ([key]) => typeof action.categoryScores?.[key] === "number",
  );
  const hasPnl =
    typeof action.pnlPct === "number" && typeof action.price === "number";
  const hasScore = typeof action.adjustedScore === "number";

  return (
    <div className="space-y-3 py-1 text-sm">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {hasScore && (
          <span>
            Adjusted score{" "}
            <b className={scoreTextClass(action.adjustedScore as number)}>
              {(action.adjustedScore as number).toFixed(1)}
            </b>
            {typeof action.overallScore === "number" &&
              ` (raw ${action.overallScore.toFixed(1)})`}
            {action.scoreRange &&
              ` · indicative range ${Math.round(action.scoreRange.low)}–${Math.round(action.scoreRange.high)} (not calibrated)`}
          </span>
        )}
        {typeof action.confidence === "number" && (
          <span>Confidence {Math.round(action.confidence)}%</span>
        )}
        {typeof action.dataCoverage === "number" && (
          <span>Data coverage {Math.round(action.dataCoverage * 100)}%</span>
        )}
        {typeof action.price === "number" && (
          <span>Price {formatMoney(action.price, currency)}</span>
        )}
        {hasPnl && (
          <span>
            Avg cost {formatMoney(action.avgCost ?? undefined, currency)} ·{" "}
            <span
              className={
                (action.pnlPct as number) >= 0 ? "text-buy" : "text-sell"
              }
            >
              {formatSignedPct(action.pnlPct as number)}
            </span>{" "}
            ({formatSignedMoney(action.pnlValue, currency)} on full holding,
            before charges/taxes)
          </span>
        )}
        {typeof action.currentWeight === "number" &&
          typeof action.targetWeight === "number" && (
            <span>
              Weight {action.currentWeight.toFixed(1)}% →{" "}
              {action.targetWeight.toFixed(1)}%
            </span>
          )}
        {action.reasonCodes && action.reasonCodes.length > 0 && (
          <span className="font-mono">{action.reasonCodes.join(" · ")}</span>
        )}
        {(action.sector || action.sectorSource || action.sectorConflict) && (
          <span>
            Sector {action.sector ?? "Unknown"}
            {action.sectorSource ? ` (${action.sectorSource})` : ""}
            {action.sectorConflict ? " · sector labels conflicted" : ""}
          </span>
        )}
        {(action.benchmarkVersion || action.benchmarkSource) && (
          <span>
            Benchmark {action.benchmarkVersion ?? "—"}
            {action.benchmarkSource ? ` · ${action.benchmarkSource}` : ""} ·
            static indicative table, not live peer medians
          </span>
        )}
        {action.scoringModelVersion && (
          <span>Scoring model {action.scoringModelVersion}</span>
        )}
        {action.scoreComputedAt && (
          <span>
            Score computed{" "}
            {typeof action.scoreComputedAt === "string"
              ? action.scoreComputedAt.slice(0, 16).replace("T", " ")
              : action.scoreComputedAt
                  .toISOString()
                  .slice(0, 16)
                  .replace("T", " ")}
          </span>
        )}
      </div>

      {categories.length > 0 && (
        <div className="space-y-1.5">
          {categories.map(([key, label]) => {
            const value = action.categoryScores?.[key] as number;
            return (
              <div key={key} className="flex items-center gap-2">
                <span className="w-36 shrink-0 text-xs text-muted-foreground">
                  {label}
                </span>
                <Progress
                  value={value}
                  className="h-1.5 flex-1"
                  indicatorColor={categoryBarClass(value)}
                />
                <span className="w-10 shrink-0 text-right font-mono text-xs">
                  {value.toFixed(1)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {action.explanation && (
        <div className="space-y-1">
          {[...action.explanation.reasons, ...action.explanation.risks].map(
            (line) => (
              <p key={line} className="text-xs text-muted-foreground">
                {line}
              </p>
            ),
          )}
        </div>
      )}

      {action.riskFlags && action.riskFlags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {action.riskFlags.map((flag) => (
            <Badge key={flag} variant="outline" className="text-[11px]">
              {flag}
            </Badge>
          ))}
        </div>
      )}

      <p className="text-xs">
        <Link
          href={`/stocks/${encodeURIComponent(action.ticker)}`}
          className="text-primary underline underline-offset-2"
        >
          View full score breakdown for {action.ticker} →
        </Link>
      </p>
    </div>
  );
}

function downloadTemplate() {
  const csv =
    "ticker,quantity,average_cost,exchange,sector\nRELIANCE.NS,10,1200,NSE,Energy\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "quantstock-portfolio-template.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

interface PortfolioResponse {
  id: number;
  revision: number;
  lastAnalyzedRevision?: number | null;
  holdings: ParsedPortfolioHolding[];
  riskProfile: "conservative" | "balanced" | "growth";
  buyBudgetMinor: number;
  saleProceedsPolicy: "fresh_cash_only" | "sale_proceeds_extra";
  market: "india" | "us";
  currency: "INR" | "USD";
}

function withClientIds(
  holdings: ParsedPortfolioHolding[],
): ParsedPortfolioHolding[] {
  return holdings.map((holding, index) => ({
    ...holding,
    clientId: holding.clientId ?? `${holding.rowNumber}-${index}`,
  }));
}

function validStoredHoldings(holdings: ParsedPortfolioHolding[]) {
  return holdings
    .filter(
      (holding) =>
        holding.ticker.trim().length > 0 &&
        Number.isFinite(holding.quantity) &&
        holding.quantity > 0 &&
        Number.isFinite(holding.avgCost) &&
        holding.avgCost > 0,
    )
    .map(
      ({ ticker, exchange, quantity, avgCost, sector, isin, sourceName }) => ({
        ticker: ticker.trim().toUpperCase(),
        exchange,
        quantity,
        avgCost,
        sector,
        // Keep the import identifiers so analysis can re-resolve the Yahoo
        // symbol by ISIN/name if the stored ticker ever stops returning prices.
        isin: isin?.trim() ? isin.trim().toUpperCase() : null,
        sourceName: sourceName?.trim() ? sourceName.trim() : null,
      }),
    );
}

async function readApiResponse<T>(
  response: Response,
  fallbackMessage: string,
): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  let data: unknown = null;
  if (contentType.includes("application/json")) {
    try {
      data = await response.json();
    } catch {
      throw new Error("The server returned invalid JSON");
    }
  }
  if (!response.ok) {
    const apiError =
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : fallbackMessage;
    throw new Error(apiError);
  }
  if (response.status === 204) return undefined as T;
  if (data === null) throw new Error("The server returned an empty response");
  return data as T;
}

export default function Portfolio() {
  const { market } = useMarket();
  const fileRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [openCode, setOpenCode] = useState("");
  const [createCode, setCreateCode] = useState("");
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null);
  const [holdings, setHoldings] = useState<ParsedPortfolioHolding[]>([]);
  const [budget, setBudget] = useState("5000");
  const [riskProfile, setRiskProfile] = useState<
    "conservative" | "balanced" | "growth"
  >("balanced");
  const [salePolicy, setSalePolicy] = useState<
    "fresh_cash_only" | "sale_proceeds_extra"
  >("sale_proceeds_extra");
  const [analysis, setAnalysis] = useState<Record<string, unknown> | null>(
    null,
  );
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [changed, setChanged] = useState(false);
  const [expandedActions, setExpandedActions] = useState<Set<string>>(
    new Set(),
  );

  function markChanged() {
    setChanged(true);
  }

  async function uploadFile(file: File, isReUpload = false) {
    setLoading(true);
    setError("");
    try {
      const parsed = await parsePortfolioFile(file);
      // Rows whose ISIN is not in the hard-coded map get their ticker
      // resolved by searching Yahoo with the ISIN itself.
      const unmappedEquities = parsed.filter((holding) => !holding.ticker);
      // Why recursive instead of a for-loop retry: the second attempt must
      // wait for the first to fail (SonarLint S9382 flags await-in-loop).
      const searchYahoo = async (
        query: string,
        allowRetry = true,
      ): Promise<
        Array<{ ticker: string; companyName: string; exchange: string }>
      > => {
        try {
          const response = await fetch(
            `/api/stocks/search?q=${encodeURIComponent(query)}&market=india`,
          );
          if (!response.ok) {
            return allowRetry ? searchYahoo(query, false) : [];
          }
          return (await response.json()) as Array<{
            ticker: string;
            companyName: string;
            exchange: string;
          }>;
        } catch {
          // One retry, then resolve as "not found".
          return allowRetry ? searchYahoo(query, false) : [];
        }
      };
      const resolvedEquities = await Promise.all(
        unmappedEquities.map(async (holding) => {
          // Yahoo resolves the ISIN identifier itself, so the top hit is
          // trusted without further checks (prefer the NSE listing).
          const isin = holding.isin?.trim().toUpperCase();
          if (!isin) return holding;
          const byIsin = await searchYahoo(isin);
          const match =
            byIsin.find((candidate) => candidate.ticker.endsWith(".NS")) ??
            byIsin[0];
          if (!match) {
            return {
              ...holding,
              error:
                "ISIN lookup did not find a ticker on Yahoo Finance — enter the ticker manually",
            };
          }
          return {
            ...holding,
            ticker: match.ticker,
            exchange: match.exchange || "NSE",
            error: undefined,
          };
        }),
      );
      const resolvedByRow = new Map(
        resolvedEquities.map((holding) => [holding.rowNumber, holding]),
      );
      const withFallback = parsed.map(
        (holding) => resolvedByRow.get(holding.rowNumber) ?? holding,
      );
      if (portfolio || isReUpload) {
        // When a portfolio already exists or this is an explicit re-upload,
        // fully replace the current holdings with the newly uploaded file.
        setHoldings(withClientIds(withFallback));
        setChanged(true);
        setError("");
        return;
      }
      setHoldings(withClientIds(withFallback));
      markChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not read portfolio file",
      );
    } finally {
      setLoading(false);
    }
  }

  function triggerReUpload() {
    if (holdings.length === 0 && !portfolio) return;
    if (
      !window.confirm(
        "Replace all current holdings with a new uploaded file? Unsaved changes will be lost.",
      )
    )
      return;
    fileRef.current?.click();
  }

  async function createPortfolio() {
    if (!/^\d{10}$/.test(createCode)) {
      setError("Enter exactly 10 digits");
      return;
    }
    if (!holdings.length) {
      setError("Upload or enter at least one holding");
      return;
    }
    const budgetMinor = Math.round(Number(budget) * 100);
    if (!Number.isFinite(budgetMinor) || budgetMinor < 0) {
      setError("Enter a valid fresh-cash budget");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/portfolios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: createCode,
          market,
          currency: market === "india" ? "INR" : "USD",
          riskProfile,
          buyBudgetMinor: Math.round(Number(budget) * 100),
          saleProceedsPolicy: salePolicy,
          holdings: validStoredHoldings(holdings),
        }),
      });
      const data = await readApiResponse<{
        id: number;
        revision: number;
      }>(response, "Could not create portfolio");
      setPortfolio({
        id: data.id,
        revision: data.revision,
        holdings,
        riskProfile,
        buyBudgetMinor: Math.round(Number(budget) * 100),
        saleProceedsPolicy: salePolicy,
        market,
        currency: market === "india" ? "INR" : "USD",
      });
      setCode(createCode);
      setChanged(false);
      try {
        const analysisResponse = await fetch(
          `/api/portfolios/${data.id}/analyze`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              code: createCode,
              expectedRevision: data.revision,
              riskProfile,
              buyBudgetMinor: Math.round(Number(budget) * 100),
              saleProceedsPolicy: salePolicy,
            }),
          },
        );
        const result = await readApiResponse<Record<string, unknown>>(
          analysisResponse,
          "Portfolio saved, but reassessment failed",
        );
        setAnalysis(result);
      } catch (analysisError) {
        setError(
          analysisError instanceof Error
            ? analysisError.message
            : "Portfolio saved, but reassessment failed",
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create portfolio",
      );
    } finally {
      setLoading(false);
    }
  }

  async function accessPortfolio() {
    if (!/^\d{10}$/.test(openCode)) {
      setError("Enter exactly 10 digits");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/portfolios/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: openCode }),
      });
      const data = await readApiResponse<PortfolioResponse>(
        response,
        "Could not access portfolio",
      );
      setPortfolio(data);
      setHoldings(withClientIds(data.holdings));
      setBudget((data.buyBudgetMinor / 100).toString());
      setRiskProfile(data.riskProfile);
      setSalePolicy(data.saleProceedsPolicy);
      setCode(openCode);
      setChanged(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not access portfolio",
      );
    } finally {
      setLoading(false);
    }
  }

  async function saveAndMaybeReassess(reassess: boolean) {
    if (!portfolio) return;
    const budgetMinor = Math.round(Number(budget) * 100);
    if (!Number.isFinite(budgetMinor) || budgetMinor < 0) {
      setError("Check the budget and every holding before saving");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const body = {
        code,
        market: portfolio.market,
        currency: portfolio.currency,
        riskProfile,
        buyBudgetMinor: Math.round(Number(budget) * 100),
        saleProceedsPolicy: salePolicy,
        holdings: validStoredHoldings(holdings),
        expectedRevision: portfolio.revision,
      };
      const saveResponse = await fetch(`/api/portfolios/${portfolio.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const saved = await readApiResponse<{
        id: number;
        revision: number;
        changedSinceLastAnalysis: boolean;
      }>(saveResponse, "Could not save portfolio");

      const updated = { ...portfolio, revision: saved.revision };
      setPortfolio(updated);
      if (reassess) {
        const analysisResponse = await fetch(
          `/api/portfolios/${portfolio.id}/analyze`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              code,
              expectedRevision: saved.revision,
              riskProfile,
              buyBudgetMinor: Math.round(Number(budget) * 100),
              saleProceedsPolicy: salePolicy,
            }),
          },
        );
        const result = await readApiResponse<Record<string, unknown>>(
          analysisResponse,
          "Could not reassess portfolio",
        );
        setAnalysis(result);
        setChanged(false);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update portfolio",
      );
    } finally {
      setLoading(false);
    }
  }

  function deleteHolding(index: number) {
    setHoldings((current) => current.filter((_, i) => i !== index));
    markChanged();
  }

  async function deletePortfolio() {
    if (!portfolio) return;
    if (!window.confirm("Delete this stored portfolio permanently?")) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/portfolios/${portfolio.id}`, {
        method: "DELETE",
        headers: { "X-Portfolio-Code": code },
      });
      await readApiResponse<void>(response, "Could not delete portfolio");
      setPortfolio(null);
      setHoldings([]);
      setAnalysis(null);
      setChanged(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete portfolio",
      );
    } finally {
      setLoading(false);
    }
  }

  function updateHolding(
    index: number,
    field: "ticker" | "quantity" | "avgCost",
    value: string,
  ) {
    setHoldings((current) =>
      current.map((holding, i) => {
        if (i !== index) return holding;
        const updated = {
          ...holding,
          [field]: field === "ticker" ? value.toUpperCase() : Number(value),
        };
        let error: string | undefined;
        if (!updated.ticker.trim()) error = "Ticker is required";
        if (!Number.isFinite(updated.quantity) || updated.quantity <= 0)
          error = error ?? "Quantity must be positive";
        if (!Number.isFinite(updated.avgCost) || updated.avgCost <= 0)
          error = error ?? "Average cost must be positive";
        return { ...updated, error };
      }),
    );
    markChanged();
  }

  function stepQuantity(index: number, delta: 1 | -1) {
    const current = holdings[index]?.quantity;
    const base = Number.isFinite(current) ? (current as number) : 0;
    updateHolding(index, "quantity", String(Math.max(0, base + delta)));
  }

  function addHolding() {
    setHoldings((current) => [
      ...current,
      {
        ticker: "",
        exchange: null,
        quantity: 0,
        avgCost: 0,
        sector: null,
        rowNumber: current.length + 1,
        clientId: `new-${Date.now()}-${current.length}`,
      },
    ]);
    markChanged();
  }

  const analysisCurrency =
    (analysis?.currency as string | undefined) ??
    (market === "india" ? "INR" : "USD");
  const analysisRulesVersion = analysis?.rulesVersion as string | undefined;

  /** Toggle the evidence detail row for one action (keyed by ticker+side+idx). */
  function toggleActionDetail(key: string) {
    setExpandedActions((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const analysisStatus = analysis?.status;
  let analysisTitle = "Current recommendations";
  if (analysisStatus === "blocked") {
    analysisTitle = "Complete analysis blocked";
  } else if (analysisStatus === "partial") {
    analysisTitle = "Partial preview";
  }
  const excludedReasonLabel: Record<string, string> = {
    missing_price: "no usable price",
    missing_score: "score unavailable",
    candidate_data_unavailable: "candidate data unavailable",
  };
  const excludedEntries = Array.isArray(analysis?.excludedHoldings)
    ? (analysis.excludedHoldings as Array<{ ticker: string; reason?: string }>)
    : [];
  let blockedHoldingsLabel = "none";
  if (excludedEntries.length > 0) {
    blockedHoldingsLabel = excludedEntries
      .map(
        (e) =>
          `${e.ticker} (${excludedReasonLabel[e.reason ?? ""] ?? e.reason ?? "excluded"})`,
      )
      .join(", ");
  } else if (Array.isArray(analysis?.blockedHoldings)) {
    blockedHoldingsLabel = analysis.blockedHoldings.join(", ");
  }

  return (
    <div className="container mx-auto p-3 sm:p-4 md:p-8 space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2">
            <BriefcaseBusiness className="w-7 h-7" /> Portfolio
          </h1>
          <p className="text-muted-foreground">
            Deterministic rules-based portfolio review. No AI or trade
            execution.
          </p>
        </div>
        <Button variant="outline" onClick={downloadTemplate}>
          <Download className="w-4 h-4 mr-2" /> Template
        </Button>
      </div>

      {!portfolio && holdings.length === 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Open an existing portfolio</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Enter the 10-digit code you used when creating the portfolio.
              </p>
              <div className="space-y-2">
                <Label htmlFor="open-code">Portfolio code</Label>
                <Input
                  id="open-code"
                  inputMode="numeric"
                  maxLength={10}
                  value={openCode}
                  onChange={(event) =>
                    setOpenCode(event.target.value.replace(/\D/g, ""))
                  }
                  placeholder="Enter 10-digit code"
                />
              </div>
              <Button
                className="w-full"
                onClick={accessPortfolio}
                disabled={loading}
              >
                Open Portfolio
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Create a new portfolio</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Choose a 10-digit code, then upload a broker report or start
                manually.
              </p>
              <div className="space-y-2">
                <Label htmlFor="create-code">Choose a 10-digit code</Label>
                <Input
                  id="create-code"
                  inputMode="numeric"
                  maxLength={10}
                  value={createCode}
                  onChange={(event) =>
                    setCreateCode(event.target.value.replace(/\D/g, ""))
                  }
                  placeholder="Choose 10 digits"
                />
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="outline"
                  className="min-h-11 flex-1 sm:min-h-9"
                  onClick={() => fileRef.current?.click()}
                  disabled={loading}
                >
                  <Upload className="w-4 h-4 mr-2" /> Upload CSV / XLSX
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 flex-1 sm:min-h-9"
                  onClick={() => {
                    setHoldings([
                      {
                        ticker: "",
                        exchange: null,
                        quantity: 0,
                        avgCost: 0,
                        sector: null,
                        rowNumber: 1,
                        clientId: `new-${Date.now()}-0`,
                      },
                    ]);
                    markChanged();
                  }}
                  disabled={loading}
                >
                  Start manually
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Hidden file input used for both initial uploads and re-uploads. */}
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.xlsx"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void uploadFile(file, Boolean(portfolio || holdings.length > 0));
        }}
      />

      {!portfolio && error && (
        <p role="alert" aria-live="polite" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {(holdings.length > 0 || portfolio) && (
        <Card>
          <CardHeader>
            <CardTitle>Holdings</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border bg-secondary/30 p-3 text-sm">
              <b>
                {portfolio
                  ? "User holdings — review, add, edit, or remove"
                  : "Step 1: Review imported holdings"}
              </b>
              <p className="mt-1 text-muted-foreground">
                Quantity and average cost come from your report. You may edit or
                remove them; the model will only recommend buy/sell actions.
              </p>
              {!portfolio && (
                <p className="mt-1 text-muted-foreground">
                  Step 2: choose risk profile and budget, then click{" "}
                  <b>Save &amp; Get Recommendations</b>.
                </p>
              )}
              {portfolio && (
                <p className="mt-1 text-muted-foreground">
                  Edit these holdings after any buy or sell. Save the updated
                  holdings, then reassess to generate a completely refreshed
                  recommendation table.
                </p>
              )}
            </div>
            {!portfolio && (
              <div className="rounded-lg border p-3">
                <Label htmlFor="create-code-in-holdings">
                  Your new 10-digit portfolio code
                </Label>
                <Input
                  id="create-code-in-holdings"
                  inputMode="numeric"
                  maxLength={10}
                  value={createCode}
                  onChange={(event) =>
                    setCreateCode(event.target.value.replace(/\D/g, ""))
                  }
                  placeholder="Choose 10 digits"
                  className="mt-2"
                />
              </div>
            )}
            <div className="grid md:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="budget">
                  Fresh-cash maximum ({market === "india" ? "INR" : "USD"})
                </Label>
                <Input
                  id="budget"
                  type="number"
                  min="0"
                  value={budget}
                  onChange={(event) => {
                    setBudget(event.target.value);
                    markChanged();
                  }}
                />
              </div>
              <div>
                <Label htmlFor="risk">Risk profile</Label>
                <select
                  id="risk"
                  className="flex h-11 w-full rounded-md border bg-background px-3 text-base sm:h-10 sm:text-sm"
                  value={riskProfile}
                  onChange={(event) => {
                    setRiskProfile(event.target.value as typeof riskProfile);
                    markChanged();
                  }}
                >
                  <option value="conservative">Conservative</option>
                  <option value="balanced">Balanced</option>
                  <option value="growth">Growth</option>
                </select>
              </div>
              <div>
                <Label htmlFor="salePolicy">Sale proceeds</Label>
                <select
                  id="salePolicy"
                  className="flex h-11 w-full rounded-md border bg-background px-3 text-base sm:h-10 sm:text-sm"
                  value={salePolicy}
                  onChange={(event) => {
                    setSalePolicy(event.target.value as typeof salePolicy);
                    markChanged();
                  }}
                >
                  <option value="sale_proceeds_extra">
                    Use modeled proceeds for replacement buys
                  </option>
                  <option value="fresh_cash_only">Fresh cash only</option>
                </select>
              </div>
            </div>

            {/* Mobile: one stacked card per holding — every field stays
                visible and editable, nothing is squeezed or hidden. */}
            <div className="space-y-3 md:hidden">
              {holdings.map((holding, index) => (
                <div
                  key={holding.clientId}
                  className="space-y-3 rounded-lg border p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <Label htmlFor={`m-ticker-${holding.clientId}`}>
                        Ticker
                      </Label>
                      <Input
                        id={`m-ticker-${holding.clientId}`}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        value={holding.ticker}
                        onChange={(event) =>
                          updateHolding(index, "ticker", event.target.value)
                        }
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="mt-5 shrink-0 text-destructive hover:text-destructive"
                      aria-label={`Remove ${holding.ticker || "this holding"}`}
                      onClick={() => deleteHolding(index)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor={`m-shares-${holding.clientId}`}>
                        Shares
                      </Label>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                          aria-label={`Decrease shares for ${holding.ticker || "this holding"}`}
                          disabled={holding.quantity <= 0}
                          onClick={() => stepQuantity(index, -1)}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <Input
                          id={`m-shares-${holding.clientId}`}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          className="min-w-0 flex-1 text-center"
                          value={holding.quantity}
                          onChange={(event) =>
                            updateHolding(index, "quantity", event.target.value)
                          }
                        />
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
                          aria-label={`Increase shares for ${holding.ticker || "this holding"}`}
                          onClick={() => stepQuantity(index, 1)}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`m-cost-${holding.clientId}`}>
                        Average cost
                      </Label>
                      <Input
                        id={`m-cost-${holding.clientId}`}
                        type="number"
                        inputMode="decimal"
                        min="0"
                        value={holding.avgCost}
                        onChange={(event) =>
                          updateHolding(index, "avgCost", event.target.value)
                        }
                      />
                    </div>
                  </div>
                  <p
                    className={
                      holding.error
                        ? "text-xs text-destructive"
                        : "text-xs text-muted-foreground"
                    }
                  >
                    {holding.error ? holding.error : "Ready"}
                  </p>
                </div>
              ))}
              {holdings.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No holdings yet.
                </p>
              )}
            </div>

            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ticker</TableHead>
                    <TableHead>Shares</TableHead>
                    <TableHead>Average cost</TableHead>
                    <TableHead>Import status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {holdings.map((holding, index) => (
                    <TableRow key={holding.clientId}>
                      <TableCell>
                        <Input
                          value={holding.ticker}
                          onChange={(event) =>
                            updateHolding(index, "ticker", event.target.value)
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-9 w-9 shrink-0"
                            aria-label={`Decrease shares for ${holding.ticker || "this holding"}`}
                            disabled={holding.quantity <= 0}
                            onClick={() => stepQuantity(index, -1)}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <Input
                            type="number"
                            min="0"
                            className="min-w-0 flex-1 text-center"
                            value={holding.quantity}
                            onChange={(event) =>
                              updateHolding(
                                index,
                                "quantity",
                                event.target.value,
                              )
                            }
                          />
                          <Button
                            variant="outline"
                            size="icon"
                            className="h-9 w-9 shrink-0"
                            aria-label={`Increase shares for ${holding.ticker || "this holding"}`}
                            onClick={() => stepQuantity(index, 1)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          value={holding.avgCost}
                          onChange={(event) =>
                            updateHolding(index, "avgCost", event.target.value)
                          }
                        />
                      </TableCell>
                      <TableCell>
                        {holding.error ? (
                          <span className="text-xs text-destructive">
                            {holding.error}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            Ready
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => deleteHolding(index)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button
                variant="outline"
                className="min-h-11 sm:min-h-9"
                onClick={addHolding}
              >
                Add Stock
              </Button>
              <Button
                variant="outline"
                className="min-h-11 sm:min-h-9"
                onClick={triggerReUpload}
                disabled={loading}
              >
                <Upload className="w-4 h-4 mr-2" /> Re-upload portfolio file
              </Button>
              {portfolio && (
                <Button
                  variant="destructive"
                  className="min-h-11 sm:min-h-9"
                  onClick={() => void deletePortfolio()}
                  disabled={loading}
                >
                  Delete Portfolio
                </Button>
              )}
              {!portfolio ? (
                <Button
                  className="min-h-11 w-full sm:min-h-9 sm:w-auto"
                  onClick={() => void createPortfolio()}
                  disabled={loading}
                >
                  <Save className="w-4 h-4 mr-2" /> Save & Get Recommendations
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    className="min-h-11 sm:min-h-9"
                    onClick={() => void saveAndMaybeReassess(false)}
                    disabled={!changed || loading}
                  >
                    <Save className="w-4 h-4 mr-2" /> Save Holdings
                  </Button>
                  <Button
                    className="min-h-11 sm:min-h-9"
                    onClick={() => void saveAndMaybeReassess(true)}
                    disabled={loading}
                  >
                    <RefreshCw className="w-4 h-4 mr-2" /> Recalculate /
                    Reassess
                  </Button>
                </>
              )}
            </div>
            {changed && (
              <p className="text-sm text-amber-600">
                Holdings changed. Save them, then reassess to replace the
                recommendation table.
              </p>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </CardContent>
        </Card>
      )}

      {analysis && (
        <Card>
          <CardHeader>
            <CardTitle>{analysisTitle}</CardTitle>
            {analysisStatus !== "complete" && (
              <div
                aria-live="polite"
                className="mt-2 rounded-lg border border-amber-400 bg-amber-100 p-3 text-sm text-slate-800 dark:text-slate-950"
              >
                {analysisStatus === "partial"
                  ? "Partial preview: recommendations below are based on the analysable holdings only; excluded positions are listed with reasons and are provisional."
                  : "Complete analysis blocked: no held ticker had usable price and score data, so no recommendations are generated."}{" "}
                <br />
                Excluded positions: {blockedHoldingsLabel}
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
              <div>
                <b>Fresh budget</b>
                <div>
                  {formatMoney(
                    (analysis as { freshCashBudget: number }).freshCashBudget,
                    analysisCurrency,
                  )}
                </div>
              </div>
              <div>
                <b>Gross modeled sale proceeds</b>
                <div>
                  {formatMoney(
                    (analysis as { modeledSaleProceeds: number })
                      .modeledSaleProceeds,
                    analysisCurrency,
                  )}
                </div>
              </div>
              <div>
                <b>Spendable buy budget</b>
                <div>
                  {formatMoney(
                    (analysis as { purchaseCapacity: number }).purchaseCapacity,
                    analysisCurrency,
                  )}
                </div>
              </div>
              <div>
                <b>Remaining cash</b>
                <div>
                  {formatMoney(
                    (analysis as { remainingCash: number }).remainingCash,
                    analysisCurrency,
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {analysisRulesVersion && (
                <span>Rules: {analysisRulesVersion}</span>
              )}
              <span>
                Cash context:{" "}
                {formatMoney(
                  (analysis as { freshCashBudget: number }).freshCashBudget,
                  analysisCurrency,
                )}{" "}
                fresh ·{" "}
                {formatMoney(
                  (analysis as { modeledSaleProceeds: number })
                    .modeledSaleProceeds,
                  analysisCurrency,
                )}{" "}
                modeled proceeds
              </span>
              <span>
                Click a row&apos;s Why? to see the score, category and P&amp;L
                evidence behind each action.
              </span>
              <span>
                Buy source: TOP_UP = your eligible holdings; NEW_CANDIDATE =
                fixed watchlist only (see warnings for candidate counts) — not a
                whole-market search. You may buy/sell different quantities than
                recommended.
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Priority order: confirmed fundamental exits, concentration trims,
              weak-score exits or staged sells, other trims, then buys. Buy
              recommendations retain the allocator&apos;s score and sector
              ranking.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ticker</TableHead>
                  <TableHead>Side</TableHead>
                  <TableHead>Quantity</TableHead>
                  <TableHead>Value</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead>Estimated sale P&amp;L*</TableHead>
                  <TableHead>Holding P&amp;L</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(
                  (analysis as { actions?: AnalysisAction[] }).actions ?? []
                ).filter((a) => a.side !== "hold").length === 0 ||
                analysisStatus === "blocked" ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-6">
                      {analysisStatus === "blocked"
                        ? "No recommendations — analysis blocked (see above)."
                        : "No buy, sell, or trim actions triggered under current rules. With ₹0 fresh cash, buys also need modeled sale proceeds — add fresh cash or reassess after scores move."}
                    </TableCell>
                  </TableRow>
                ) : null}
                {(
                  (
                    analysis as {
                      actions: AnalysisAction[];
                    }
                  ).actions ?? []
                )
                  .filter((a) => a.side !== "hold")
                  .map((action, index) => {
                    const key = `${action.ticker}:${action.side}:${index}`;
                    const isExpanded = expandedActions.has(key);
                    const hasPnl =
                      typeof action.pnlPct === "number" &&
                      typeof action.price === "number";
                    const hasBooked = typeof action.bookedPnlValue === "number";
                    return (
                      <Fragment key={key}>
                        <TableRow>
                          <TableCell className="font-mono">
                            {action.ticker}
                          </TableCell>
                          <TableCell>
                            <Badge variant={sideBadgeVariant(action.side)}>
                              {action.side}
                            </Badge>
                          </TableCell>
                          <TableCell>{action.quantity}</TableCell>
                          <TableCell>
                            {formatMoney(
                              action.estimatedValue,
                              analysisCurrency,
                            )}
                          </TableCell>
                          <TableCell>
                            {typeof action.adjustedScore === "number" ? (
                              <span
                                className={`font-mono font-bold ${scoreTextClass(action.adjustedScore)}`}
                                title={
                                  typeof action.overallScore === "number"
                                    ? `Adjusted ${action.adjustedScore.toFixed(1)} · raw ${action.overallScore.toFixed(1)} · confidence ${Math.round(action.confidence ?? 0)}% · coverage ${Math.round((action.dataCoverage ?? 0) * 100)}%`
                                    : undefined
                                }
                              >
                                {action.adjustedScore.toFixed(1)}
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell>
                            {hasBooked ? (
                              <span
                                className={
                                  (action.bookedPnlValue as number) >= 0
                                    ? "text-buy"
                                    : "text-sell"
                                }
                                title="What-if: P&L that would book if exactly this quantity sold at the modelled price, before charges/taxes. The app does not execute or record trades."
                              >
                                {formatSignedMoney(
                                  action.bookedPnlValue,
                                  analysisCurrency,
                                )}
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell>
                            {hasPnl ? (
                              <span
                                className={
                                  (action.pnlPct as number) >= 0
                                    ? "text-buy"
                                    : "text-sell"
                                }
                              >
                                {formatSignedPct(action.pnlPct as number)}
                                <span className="block text-[11px] text-muted-foreground">
                                  {formatSignedMoney(
                                    action.pnlValue,
                                    analysisCurrency,
                                  )}
                                </span>
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell>{action.rationale}</TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-expanded={isExpanded}
                              className="min-h-11 sm:min-h-8"
                              aria-label={`Why ${action.ticker}?`}
                              onClick={() => toggleActionDetail(key)}
                            >
                              Why?
                              {isExpanded ? (
                                <ChevronUp className="ml-1 h-3 w-3" />
                              ) : (
                                <ChevronDown className="ml-1 h-3 w-3" />
                              )}
                            </Button>
                          </TableCell>
                        </TableRow>
                        {isExpanded && (
                          <TableRow>
                            <TableCell colSpan={9}>
                              <ActionEvidenceDetail action={action} />
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
              </TableBody>
            </Table>
            <p className="text-[11px] text-muted-foreground">
              * “Estimated sale P&amp;L” is a what-if gain or loss on the
              recommended quantity at the modelled price, before charges/taxes.
              The spendable buy budget reserves 5% of fresh cash and modeled
              sale proceeds. This app never executes or records trades — your
              saved holdings are the record, and you may buy/sell different
              quantities than recommended. Edit or re-upload your holdings after
              any trade, then reassess.
            </p>
            {(() => {
              const held = (
                (analysis as { actions: AnalysisAction[] }).actions ?? []
              ).filter((a) => a.side === "hold");
              if (held.length === 0) return null;
              return (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">
                    Held positions — scored, no sell gate fired
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Every analysable holding appears here or in the table above.
                    Expand a row to see its score and which gate held it (thin
                    evidence, inside the no-trade band, or below the minimum
                    trade value).
                  </p>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ticker</TableHead>
                        <TableHead>Score</TableHead>
                        <TableHead>Confidence</TableHead>
                        <TableHead>Coverage</TableHead>
                        <TableHead>P&amp;L vs cost</TableHead>
                        <TableHead>Weight</TableHead>
                        <TableHead>Reason held</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {held.map((action, index) => {
                        const key = `held:${action.ticker}:${index}`;
                        const isExpanded = expandedActions.has(key);
                        const hasPnl =
                          typeof action.pnlPct === "number" &&
                          typeof action.price === "number";
                        return (
                          <Fragment key={key}>
                            <TableRow>
                              <TableCell className="font-mono">
                                {action.ticker}
                              </TableCell>
                              <TableCell>
                                {typeof action.adjustedScore === "number" ? (
                                  <span
                                    className={`font-mono font-bold ${scoreTextClass(action.adjustedScore)}`}
                                  >
                                    {action.adjustedScore.toFixed(1)}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                              <TableCell>
                                {typeof action.confidence === "number"
                                  ? `${Math.round(action.confidence)}%`
                                  : "—"}
                              </TableCell>
                              <TableCell>
                                {typeof action.dataCoverage === "number"
                                  ? `${Math.round(action.dataCoverage * 100)}%`
                                  : "—"}
                              </TableCell>
                              <TableCell>
                                {hasPnl ? (
                                  <span
                                    className={
                                      (action.pnlPct as number) >= 0
                                        ? "text-buy"
                                        : "text-sell"
                                    }
                                  >
                                    {formatSignedPct(action.pnlPct as number)}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                              <TableCell>
                                {typeof action.currentWeight === "number"
                                  ? `${action.currentWeight.toFixed(1)}%`
                                  : "—"}
                              </TableCell>
                              <TableCell>{action.rationale}</TableCell>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-expanded={isExpanded}
                                  className="min-h-11 sm:min-h-8"
                                  aria-label={`Why hold ${action.ticker}?`}
                                  onClick={() => toggleActionDetail(key)}
                                >
                                  Why?
                                  {isExpanded ? (
                                    <ChevronUp className="ml-1 h-3 w-3" />
                                  ) : (
                                    <ChevronDown className="ml-1 h-3 w-3" />
                                  )}
                                </Button>
                              </TableCell>
                            </TableRow>
                            {isExpanded && (
                              <TableRow>
                                <TableCell colSpan={8}>
                                  <ActionEvidenceDetail action={action} />
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              );
            })()}
            {((analysis as { warnings: string[] }).warnings ?? []).map(
              (warning) => (
                <p key={warning} className="text-xs text-muted-foreground">
                  {warning}
                </p>
              ),
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
