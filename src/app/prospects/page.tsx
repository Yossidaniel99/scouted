import { MarketBrowser } from "@/components/MarketBrowser";
import { getMarket, toQuoteCard, topProspects } from "@/lib/market";
import { QuoteRow } from "@/components/QuoteRow";

export default async function ProspectsPage() {
  const market = await getMarket();
  const featured = topProspects(market, 6);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Top prospects</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          Young players, including the 2006–2009 classes. Simulated prices only.
        </p>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        {featured.map((quote) => (
          <QuoteRow key={quote.player.id} quote={toQuoteCard(quote)} />
        ))}
      </div>
      <h2 style={{ margin: "8px 0 0", fontSize: 18 }}>Scout the full list</h2>
      <MarketBrowser quotes={market.quotes.map(toQuoteCard)} initialProspects />
    </div>
  );
}
