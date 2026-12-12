import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { Route, Switch, Router as WouterRouter } from "wouter";
import { Shell } from "@/components/layout/Shell";
import { MarketProvider } from "@/contexts/MarketContext";

import Home from "@/pages/Home";
import StockScore from "@/pages/StockScore";
import ScoringConfig from "@/pages/ScoringConfig";
import Rankings from "@/pages/Rankings";
import Portfolio from "@/pages/Portfolio";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

function Router() {
  return (
    <Shell>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/rankings" component={Rankings} />
        <Route path="/portfolio" component={Portfolio} />
        <Route path="/stocks/:ticker" component={StockScore} />
        <Route path="/scoring-config" component={ScoringConfig} />
        <Route component={NotFound} />
      </Switch>
    </Shell>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MarketProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </MarketProvider>
    </QueryClientProvider>
  );
}

export default App;
