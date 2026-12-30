import { LiveDataNote } from "@/components/LiveDataNote";
import { MarketBrowser } from "@/components/MarketBrowser";
import { formatDataUpdatedAt, getMarket, toQuoteCard } from "@/lib/market";

export default async function MarketPage() {
  const market = await getMarket();
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Market</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          Same prices for every scout · {market.asOf} UTC · simulated drift plus
          sourced facts only
        </p>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          {`data updated at ${formatDataUpdatedAt(market.dataUpdatedAt)}`}
        </p>
        <div style={{ marginTop: 10 }}>
          <LiveDataNote show={market.liveDataLoading} />
        </div>
      </div>
      <MarketBrowser quotes={market.quotes.map(toQuoteCard)} />
    </div>
  );
}
