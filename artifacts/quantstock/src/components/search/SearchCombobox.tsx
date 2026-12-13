import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { Search, Loader2, ArrowRight } from "lucide-react";
import {
  useSearchStocks,
  getSearchStocksQueryKey,
} from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useMarket } from "@/contexts/MarketContext";

function getSearchPlaceholder(compact: boolean, market: "india" | "us") {
  if (compact) return "Search tickers…";
  if (market === "india")
    return "Search Indian stocks (e.g. RELIANCE, TCS, INFY)";
  return "Search US stocks (e.g. AAPL, MSFT, NVDA)";
}

export function SearchCombobox({
  className,
  autoFocus = false,
  compact = false,
}: {
  readonly className?: string;
  readonly autoFocus?: boolean;
  readonly compact?: boolean;
}) {
  const [, setLocation] = useLocation();
  const { market } = useMarket();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Debounce the search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  // Fetch search results
  const { data: results, isLoading } = useSearchStocks(
    { q: debouncedQuery, market },
    {
      query: {
        enabled: debouncedQuery.length > 0,
        queryKey: getSearchStocksQueryKey({ q: debouncedQuery, market }),
      },
    },
  );

  // Close dropdown when tapping/clicking outside (touch has no mousedown guarantee)
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, []);

  const handleSelect = (ticker: string) => {
    setIsOpen(false);
    setLocation(
      `/stocks/${encodeURIComponent(ticker.toUpperCase())}?market=${market}`,
    );
  };

  const onSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (query.trim()) {
      handleSelect(query.trim());
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative w-full",
        compact ? "max-w-xs" : "max-w-2xl mx-auto",
        className,
      )}
    >
      <form onSubmit={onSubmit} className="relative">
        <div className="relative group">
          <Search
            className={cn(
              "absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground group-focus-within:text-primary transition-colors",
              compact ? "w-3.5 h-3.5" : "w-5 h-5 left-4",
            )}
          />
          <Input
            type="search"
            role="combobox"
            aria-expanded={isOpen && query.length > 0}
            aria-label="Search stocks"
            aria-controls="stock-search-results"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            enterKeyHint="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
            placeholder={getSearchPlaceholder(compact, market)}
            autoFocus={autoFocus}
            className={cn(
              "bg-card border-input focus-visible:border-primary font-mono uppercase",
              compact
                ? "pl-9 pr-8 h-11 sm:h-8 text-base sm:text-xs rounded-md border"
                : "pl-12 pr-12 h-14 text-base sm:text-lg border-2 shadow-sm rounded-xl",
            )}
            data-testid="input-ticker-search"
          />
          {isLoading && query === debouncedQuery && query.length > 0 && (
            <Loader2
              className={cn(
                "absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground animate-spin",
                compact ? "w-3 h-3" : "w-5 h-5 right-4",
              )}
            />
          )}
          {!isLoading && query.length > 0 && (
            <button
              type="submit"
              aria-label="Search"
              className={cn(
                "absolute right-1 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center bg-primary/10 text-primary rounded hover:bg-primary hover:text-primary-foreground transition-colors sm:min-h-0 sm:min-w-0",
                compact ? "p-2 sm:p-0.5" : "p-2.5 right-2 sm:p-1.5 sm:right-3",
              )}
              data-testid="button-search-submit"
            >
              <ArrowRight className={compact ? "w-3 h-3" : "w-4 h-4"} />
            </button>
          )}
        </div>
      </form>

      {isOpen && query.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-card border border-border rounded-xl shadow-lg overflow-hidden z-50 animate-in fade-in slide-in-from-top-2">
          {isLoading ? (
            <div className="p-4 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Searching database...
            </div>
          ) : null}
          {!isLoading && results && results.length > 0 && (
            <ul
              id="stock-search-results"
              role="listbox"
              className="scroll-thin max-h-[min(320px,60dvh)] overflow-auto py-2"
            >
              {results.map((stock) => (
                <li key={stock.ticker}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => handleSelect(stock.ticker)}
                    className="flex min-h-11 w-full flex-col justify-between gap-1 px-4 py-2.5 text-left hover:bg-secondary transition-colors md:flex-row md:items-center md:gap-4"
                    data-testid={`search-result-${stock.ticker}`}
                  >
                    <span className="flex items-center justify-between gap-2 md:contents">
                      <span className="font-mono font-bold text-foreground">
                        {stock.ticker}
                      </span>
                      <span className="text-xs font-mono px-2 py-1 rounded bg-secondary-foreground/5 text-muted-foreground md:order-3">
                        {stock.exchange}
                      </span>
                    </span>
                    <span className="text-sm text-muted-foreground truncate flex-1">
                      {stock.companyName}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!isLoading && !(results && results.length > 0) && (
            <div className="p-4 text-center text-sm text-muted-foreground">
              No exact matches for <span className="font-mono">{query}</span>.
              Press enter to force scan.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
