import { formatPct } from "./format";
import type { YesterdayBestCall } from "./yesterday-best-call";

const BG = "#07080b";
const ELEV = "#10131a";
const LINE = "#242b38";
const TEXT = "#f3f5f8";
const MUTED = "#c5cedb";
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
        padding: 40,
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
        <div style={{ display: "flex", color: LIME, fontSize: 48, fontWeight: 800 }}>Exchange XI</div>
        <div
          style={{
            display: "flex",
            background: LIME,
            color: "#14200a",
            fontSize: 28,
            fontWeight: 800,
            padding: "8px 16px",
            borderRadius: 999,
          }}
        >
          Play money
        </div>
      </div>

      {reveal.status !== "ready" || !best ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 800 }}>Yesterday&apos;s best call</div>
          <div style={{ display: "flex", color: MUTED, fontSize: 36 }}>
            {reveal.status === "waiting"
              ? "Yesterday's Daily Calls are waiting on the next price update."
              : "No human Daily Calls were scored for this day."}
          </div>
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 18,
            background: ELEV,
            border: `1px solid ${LINE}`,
            borderRadius: 28,
            padding: 32,
            flex: 1,
            marginTop: 20,
          }}
        >
          <div style={{ display: "flex", color: MUTED, fontSize: 32 }}>
            Rarest successful call · {reveal.callDay}
          </div>
          <div style={{ display: "flex", fontSize: 84, fontWeight: 800, letterSpacing: "-0.04em" }}>
            {best.shortName}
          </div>
          <div style={{ display: "flex", color: MUTED, fontSize: 36 }}>{best.club}</div>
          <div style={{ display: "flex", gap: 48 }}>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 28 }}>Move</div>
              <div style={{ display: "flex", color: UP, fontSize: 56, fontWeight: 800 }}>{formatPct(best.changePct)}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 28 }}>Callers</div>
              <div style={{ display: "flex", fontSize: 56, fontWeight: 800 }}>{best.callerCount}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", color: MUTED, fontSize: 28 }}>Rarity</div>
              <div style={{ display: "flex", color: LIME, fontSize: 56, fontWeight: 800 }}>
                {best.rarityMult.toFixed(2)}×
              </div>
            </div>
          </div>
          <div style={{ display: "flex", color: TEXT, fontSize: 34 }}>
            Called by {best.callers.map((caller) => caller.displayName).join(", ") || "a human trader"}
          </div>
        </div>
      )}
    </div>
  );
}
