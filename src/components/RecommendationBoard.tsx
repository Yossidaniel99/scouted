import Link from "next/link";
import { Money } from "@/components/Money";
import type { RecommendationBoard, RecommendationCard } from "@/lib/recommendations";

const TITLES: Record<RecommendationCard["section"], string> = {
  in_form: "In form",
  risers: "Biggest risers",
  young_model: "Young players the model likes",
  fits_xi: "Fits your XI",
};

function Card({ card }: { card: RecommendationCard }) {
  return (
    <div className="card" style={{ padding: 14, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
        <div>
          <strong>{card.shortName}</strong>
          <div className="muted" style={{ fontSize: 12 }}>
            {card.age != null ? `${card.age}y · ` : ""}
            {card.position} · {card.club}
          </div>
        </div>
        <div style={{ fontWeight: 800 }}>
          <Money coins={card.price} />
        </div>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
        {card.reason}
      </p>
      {card.availability && (
        <p style={{ margin: 0, fontSize: 12, color: "#ff7b7b" }}>{card.availability}</p>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href={`/player/${card.playerId}`} className="lime-btn">
          Buy {card.shortName}
        </Link>
        <Link href={`/player/${card.playerId}`} className="ghost-btn">
          Open player
        </Link>
      </div>
    </div>
  );
}

function Section({
  title,
  cards,
  empty,
}: {
  title: string;
  cards: RecommendationCard[];
  empty: string;
}) {
  return (
    <section style={{ display: "grid", gap: 8 }}>
      <h2 style={{ margin: 0, fontSize: 18, letterSpacing: "-0.03em" }}>{title}</h2>
      {cards.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          {empty}
        </p>
      ) : (
        cards.map((card) => <Card key={`${card.section}-${card.playerId}`} card={card} />)
      )}
    </section>
  );
}

export function RecommendationBoardView({
  board,
  signedIn,
  compact = false,
}: {
  board: RecommendationBoard;
  signedIn: boolean;
  compact?: boolean;
}) {
  const take = compact ? 2 : 8;
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <p className="chip" style={{ width: "fit-content", color: "var(--lime)", borderColor: "#314016" }}>
        Based on data
      </p>
      <Section
        title={TITLES.in_form}
        cards={board.inForm.slice(0, take)}
        empty="No football players currently meet the form sample."
      />
      <Section
        title={TITLES.risers}
        cards={board.risers.slice(0, take)}
        empty="No stored price rises across at least 2 days of history yet."
      />
      <Section
        title={TITLES.young_model}
        cards={board.youngModel.slice(0, take)}
        empty="No under-21 football players currently have a model target above price and enough minutes."
      />
      <Section
        title={TITLES.fits_xi}
        cards={signedIn ? board.fitsXi.slice(0, take) : []}
        empty={signedIn ? "No stored candidates currently fit an open slot, cash, and the 20% cap." : "Sign in to see football players who fit your XI."}
      />
    </div>
  );
}

export function RecommendationStrip({
  board,
  signedIn,
}: {
  board: RecommendationBoard;
  signedIn: boolean;
}) {
  const seen = new Set<string>();
  const cards = [
    ...board.inForm,
    ...board.risers,
    ...board.youngModel,
    ...(signedIn ? board.fitsXi : []),
  ].filter((card) => {
    if (seen.has(card.playerId)) return false;
    seen.add(card.playerId);
    return true;
  }).slice(0, 4);
  if (cards.length === 0) return null;
  return (
    <section style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18, letterSpacing: "-0.03em" }}>Recommendations</h2>
        <Link href="/market?tab=foryou" className="tap-link muted" style={{ fontSize: 13 }}>
          For you
        </Link>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
        Based on data
      </p>
      {cards.map((card) => (
        <Card key={`${card.section}-${card.playerId}`} card={card} />
      ))}
    </section>
  );
}
