import { PriceChart } from "@/components/Sparkline";
import { formatPct } from "@/lib/format";
import type { IndexSnapshot } from "@/lib/exchange-index";

export function IndexPanel({
  index,
  compact = false,
}: {
  index: IndexSnapshot;
  compact?: boolean;
}) {
  const values = index.series.map((point) => point.level);
  const labels = index.series.map((point) => point.date);
  return (
    <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" }}>
        <div>
          <strong>Exchange XI Index</strong>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            Equal-weight benchmark · rebased to 100
            {index.rebaseDate ? ` on ${index.rebaseDate}` : ""}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontWeight: 800, fontSize: compact ? 20 : 24 }}>{index.level.toFixed(2)}</div>
          <div className={index.returnPct > 0 ? "up" : index.returnPct < 0 ? "down" : "muted"} style={{ fontSize: 12 }}>
            {formatPct(index.returnPct)}
          </div>
        </div>
      </div>
      {values.length >= 2 ? (
        <PriceChart values={values} labels={labels} height={compact ? 140 : 220} />
      ) : (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          The index chart fills in as daily stored prices accumulate.
        </p>
      )}
    </section>
  );
}
