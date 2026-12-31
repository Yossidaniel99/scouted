import { formatPct, formatPlayMoney } from "../format";
import type {
  LeaderboardCardModel,
  MarketCardModel,
  MoversCardModel,
  PlayerCardModel,
  SocialCardModel,
} from "./types";

const BG = "#07080b";
const ELEV = "#10131a";
const LINE = "#242b38";
const TEXT = "#f3f5f8";
const MUTED = "#93a0b5";
const LIME = "#c8f542";
const UP = "#3dd68c";
const DOWN = "#ff6b7a";

function BrandBar() {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        width: "100%",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", color: LIME, fontSize: 28, fontWeight: 800, letterSpacing: -0.5 }}>
          Exchange XI
        </div>
        <div style={{ display: "flex", color: MUTED, fontSize: 18 }}>exchangexi.com</div>
      </div>
      <div
        style={{
          display: "flex",
          background: LIME,
          color: "#14200a",
          fontSize: 18,
          fontWeight: 800,
          padding: "8px 14px",
          borderRadius: 999,
        }}
      >
        Play money
      </div>
    </div>
  );
}

function PlayerCard({
  model,
  photo,
  logo,
  spark,
}: {
  model: PlayerCardModel;
  photo: string | null;
  logo: string | null;
  spark: string | null;
}) {
  const tone = model.changePct > 0 ? UP : model.changePct < 0 ? DOWN : MUTED;
  return (
    <div
      style={{
        display: "flex",
        width: 1200,
        height: 675,
        background: BG,
        color: TEXT,
        padding: 36,
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <BrandBar />
      <div style={{ display: "flex", gap: 36, alignItems: "stretch", flex: 1, marginTop: 24 }}>
        <div
          style={{
            display: "flex",
            width: 340,
            background: `linear-gradient(180deg, ${model.clubColor} 0%, #10141c 55%, #0a0d12 100%)`,
            border: `2px solid ${LINE}`,
            borderRadius: 28,
            padding: 22,
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", width: "100%", justifyContent: "space-between" }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 14, fontWeight: 700 }}>AVG</div>
              <div style={{ display: "flex", fontSize: 42, fontWeight: 800 }}>
                {model.avgRating == null ? "—" : model.avgRating.toFixed(1)}
              </div>
            </div>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} width={48} height={48} alt="" style={{ borderRadius: 999, background: "white" }} />
            ) : (
              <div style={{ display: "flex", width: 48, height: 48 }} />
            )}
          </div>
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photo}
              width={168}
              height={168}
              alt=""
              style={{ borderRadius: 999, objectFit: "cover", border: "3px solid rgba(255,255,255,0.45)" }}
            />
          ) : (
            <div
              style={{
                display: "flex",
                width: 168,
                height: 168,
                borderRadius: 999,
                background: "#1b2433",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 48,
                fontWeight: 800,
              }}
            >
              {model.initials}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <div style={{ display: "flex", fontSize: 26, fontWeight: 800, textAlign: "center" }}>{model.name}</div>
            <div style={{ display: "flex", color: MUTED, fontSize: 18, marginTop: 4 }}>{model.club}</div>
          </div>
        </div>
        <div
          style={{
            display: "flex",
            flex: 1,
            background: ELEV,
            border: `1px solid ${LINE}`,
            borderRadius: 28,
            padding: 32,
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 18 }}>Play-money price</div>
              <div style={{ display: "flex", fontSize: 56, fontWeight: 800 }}>{formatPlayMoney(model.price)}</div>
            </div>
            <div style={{ display: "flex", gap: 28 }}>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", color: MUTED, fontSize: 16 }}>Change</div>
                <div style={{ display: "flex", color: tone, fontSize: 36, fontWeight: 800 }}>
                  {formatPct(model.changePct)}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", color: MUTED, fontSize: 16 }}>Avg rating</div>
                <div style={{ display: "flex", fontSize: 36, fontWeight: 800 }}>
                  {model.avgRating == null ? "—" : model.avgRating.toFixed(1)}
                </div>
              </div>
            </div>
          </div>
          {spark ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 16 }}>Last 30 days</div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={spark} width={560} height={150} alt="" />
            </div>
          ) : (
            <div style={{ display: "flex", color: MUTED, fontSize: 18 }}>
              {model.spark.length >= 2 ? "Price range over the last 30 days: under 1%" : "Price history unavailable"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MoversCard({ model }: { model: MoversCardModel }) {
  const col = (title: string, rows: Array<{ name: string; changePct: number }>, color: string) => (
    <div
      style={{
        display: "flex",
        flex: 1,
        flexDirection: "column",
        background: ELEV,
        border: `1px solid ${LINE}`,
        borderRadius: 24,
        padding: 24,
        gap: 16,
      }}
    >
      <div style={{ display: "flex", color, fontSize: 24, fontWeight: 800 }}>{title}</div>
      {rows.map((row) => (
        <div
          key={row.name}
          style={{ display: "flex", justifyContent: "space-between", fontSize: 28, fontWeight: 700 }}
        >
          <div style={{ display: "flex" }}>{row.name}</div>
          <div style={{ display: "flex", color }}>{formatPct(row.changePct)}</div>
        </div>
      ))}
    </div>
  );
  return (
    <div
      style={{
        display: "flex",
        width: 1200,
        height: 675,
        background: BG,
        color: TEXT,
        padding: 36,
        flexDirection: "column",
        gap: 24,
      }}
    >
      <BrandBar />
      <div style={{ display: "flex", fontSize: 36, fontWeight: 800 }}>Daily play-money movers</div>
      <div style={{ display: "flex", gap: 24, flex: 1 }}>
        {col("Risers", model.risers, UP)}
        {col("Fallers", model.fallers, DOWN)}
      </div>
    </div>
  );
}

function LeaderboardCard({ model }: { model: LeaderboardCardModel }) {
  return (
    <div
      style={{
        display: "flex",
        width: 1200,
        height: 675,
        background: BG,
        color: TEXT,
        padding: 36,
        flexDirection: "column",
        gap: 24,
      }}
    >
      <BrandBar />
      <div style={{ display: "flex", fontSize: 36, fontWeight: 800 }}>Weekly season leaders</div>
      <div style={{ display: "flex", color: MUTED, fontSize: 20 }}>{model.periodKey} · play money</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, flex: 1 }}>
        {model.rows.map((row) => (
          <div
            key={row.rank}
            style={{
              display: "flex",
              justifyContent: "space-between",
              background: ELEV,
              border: `1px solid ${LINE}`,
              borderRadius: 20,
              padding: "18px 24px",
              fontSize: 32,
              fontWeight: 800,
            }}
          >
            <div style={{ display: "flex" }}>
              {row.rank}. {row.name}
              {row.isBot ? " (bot)" : ""}
            </div>
            <div style={{ display: "flex", color: row.returnPct >= 0 ? UP : DOWN }}>{formatPct(row.returnPct)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MarketCard({ model }: { model: MarketCardModel }) {
  return (
    <div
      style={{
        display: "flex",
        width: 1200,
        height: 675,
        background: BG,
        color: TEXT,
        padding: 36,
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <BrandBar />
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", color: MUTED, fontSize: 24 }}>Trades today</div>
        <div style={{ display: "flex", fontSize: 96, fontWeight: 800, color: LIME }}>{model.tradesToday}</div>
        {model.botTrades ? (
          <div style={{ display: "flex", color: MUTED, fontSize: 24 }}>
            {model.tradesToday - model.botTrades} by human traders · {model.botTrades} by bots
          </div>
        ) : null}
        <div style={{ display: "flex", fontSize: 28 }}>Free play-money football market</div>
      </div>
      <div style={{ display: "flex", color: MUTED, fontSize: 20 }}>{model.date}</div>
    </div>
  );
}

export function SocialCardView({
  model,
  photo,
  logo,
  spark,
}: {
  model: SocialCardModel;
  photo: string | null;
  logo: string | null;
  spark: string | null;
}) {
  if (model.kind === "player") return <PlayerCard model={model} photo={photo} logo={logo} spark={spark} />;
  if (model.kind === "movers") return <MoversCard model={model} />;
  if (model.kind === "leaderboard") return <LeaderboardCard model={model} />;
  return <MarketCard model={model} />;
}
