import { Suspense } from "react";
import { Navigate, Route, Routes, matchPath, useLocation } from "react-router-dom";
import AppShell from "./components/AppShell";
import { lazyPage } from "./lib/lazyPage";

// The page this visit opens on is requested right here, before React has drawn
// anything, instead of when its route first renders.
function page(load, ...paths) {
  if (typeof window !== "undefined" && paths.some((path) => matchPath(path, window.location.pathname))) {
    load().catch(() => {}); // lazyPage asks again and handles the failure
  }
  return lazyPage(load);
}

const MarketFlowPage = page(() => import("./pages/MarketFlowPage"), "/", "/market-flow");
const LiquidationMapPage = page(() => import("./pages/LiquidationMapPage"), "/liquidations");
const RelativeStrengthPage = page(() => import("./pages/RelativeStrengthPage"), "/relative-strength");
const ResearchPage = page(() => import("./pages/ResearchPage"), "/research");
const TokenAnalyticsPage = page(() => import("./pages/TokenAnalyticsPage"), "/token-analytics");
const TeamDistributionPage = page(() => import("./pages/TeamDistributionPage"), "/team-wallets");
const WalletLookupPage = page(() => import("./pages/WalletLookupPage"), "/explorer", "/wallets");
const WalletPage = page(() => import("./pages/WalletPage"), "/wallets/:address");
const WatchPage = page(() => import("./pages/WatchPage"), "/watch");
const EntitiesPage = page(() => import("./pages/EntitiesPage"), "/entities");
const EntityPage = page(() => import("./pages/EntityPage"), "/entities/:entityId");
const TrackedWalletsPage = page(() => import("./pages/TrackedWalletsPage"), "/tracked");
const UnstakingPage = page(() => import("./pages/UnstakingPage"), "/unstaking");
const UsdcRevenuePage = page(() => import("./pages/UsdcRevenuePage"), "/usdc-revenue");
const AssistanceFundPage = page(() => import("./pages/AssistanceFundPage"), "/assistance-fund");

// Everything used to live under /app; keep old links and bookmarks working.
function LegacyAppRedirect() {
  const location = useLocation();
  const rest = location.pathname.replace(/^\/app(?=\/|$)/, "");
  const target = !rest || rest === "/" ? "/explorer" : rest;
  return <Navigate to={`${target}${location.search}${location.hash}`} replace />;
}

export default function App() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="/app/*" element={<LegacyAppRedirect />} />

        <Route element={<AppShell />}>
          <Route index element={<Navigate to="/market-flow" replace />} />
          <Route path="explorer" element={<WalletLookupPage />} />
          <Route path="market-flow" element={<MarketFlowPage />} />
          <Route path="liquidations" element={<LiquidationMapPage />} />
          <Route path="unstaking" element={<UnstakingPage />} />
          <Route path="usdc-revenue" element={<UsdcRevenuePage />} />
          <Route path="assistance-fund" element={<AssistanceFundPage />} />
          <Route path="relative-strength" element={<RelativeStrengthPage />} />
          <Route path="watch" element={<WatchPage />} />
          <Route path="research" element={<ResearchPage />} />
          <Route path="token-analytics" element={<TokenAnalyticsPage />} />
          <Route path="team-wallets" element={<TeamDistributionPage />} />
          <Route path="entities" element={<EntitiesPage />} />
          <Route path="entities/:entityId" element={<EntityPage />} />
          <Route path="tracked" element={<TrackedWalletsPage />} />
          <Route path="wallets" element={<WalletLookupPage showWallets />} />
          <Route path="wallets/:address" element={<WalletPage />} />
          <Route path="*" element={<Navigate to="/market-flow" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
