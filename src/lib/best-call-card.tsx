import { formatPct } from "./format";
import type { YesterdayBestCall } from "./yesterday-best-call";

const BG = "#07080b";
const ELEV = "#10131a";
const LINE = "#242b38";
const TEXT = "#f3f5f8";
const MUTED = "#93a0b5";
const LIME = "#c8f542";
const UP = "#3dd68c";

export function BestCallCardView({ reveal }: { reveal: YesterdayBestCall }) {
  const best = reveal.best;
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
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", color: LIME, fontSize: 44, fontWeight: 800 }}>Exchange XI</div>
          <div style={{ display: "flex", color: MUTED, fontSize: 30 }}>exchangexi.com</div>
        </div>
        <div
          style={{
            display: "flex",
            background: LIME,
            color: "#14200a",
            fontSize: 28,
            fontWeight: 800,
            padding: "8px 14px",
            borderRadius: 999,
          }}
        >
          Play money
        </div>
      </div>

      {reveal.status !== "ready" || !best ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", fontSize: 56, fontWeight: 800 }}>Yesterday&apos;s best call</div>
          <div style={{ display: "flex", color: MUTED, fontSize: 34 }}>
            {reveal.status === "waiting"
              ? "Yesterday's Daily Calls are waiting on the next price update."
              : "No human Daily Calls were scored for this day."}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 24, flex: 1, marginTop: 24 }}>
          <div
            style={{
              display: "flex",
              flex: 1.2,
              flexDirection: "column",
              justifyContent: "space-between",
              background: ELEV,
              border: `1px solid ${LINE}`,
              borderRadius: 28,
              padding: 32,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 30 }}>Rarest successful call · {reveal.callDay}</div>
              <div style={{ display: "flex", fontSize: 68, fontWeight: 800 }}>{best.shortName}</div>
              <div style={{ display: "flex", color: MUTED, fontSize: 34 }}>{best.club}</div>
            </div>
            <div style={{ display: "flex", gap: 28 }}>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", color: MUTED, fontSize: 26 }}>Move</div>
                <div style={{ display: "flex", color: UP, fontSize: 48, fontWeight: 800 }}>{formatPct(best.changePct)}</div>
              </div>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", color: MUTED, fontSize: 26 }}>Callers</div>
                <div style={{ display: "flex", fontSize: 48, fontWeight: 800 }}>{best.callerCount}</div>
              </div>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", color: MUTED, fontSize: 26 }}>Rarity</div>
                <div style={{ display: "flex", color: LIME, fontSize: 48, fontWeight: 800 }}>
                  {best.rarityMult.toFixed(2)}×
                </div>
              </div>
            </div>
            <div style={{ display: "flex", color: MUTED, fontSize: 30 }}>
              Called by {best.callers.map((caller) => caller.displayName).join(", ") || "a human trader"}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              flex: 1,
              flexDirection: "column",
              gap: 14,
              background: ELEV,
              border: `1px solid ${LINE}`,
              borderRadius: 28,
              padding: 28,
            }}
          >
            <div style={{ display: "flex", fontSize: 36, fontWeight: 800 }}>Top 3 rare calls</div>
            {reveal.top.map((pick, index) => (
              <div
                key={pick.playerId}
                style={{ display: "flex", justifyContent: "space-between", fontSize: 34, fontWeight: 700 }}
              >
                <div style={{ display: "flex" }}>
                  {index + 1}. {pick.shortName}
                </div>
                <div style={{ display: "flex", color: UP }}>{formatPct(pick.changePct)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
