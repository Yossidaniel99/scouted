import { formatPct } from "@/lib/format";
import type { VsIndexView } from "@/lib/portfolio";

export function VsIndexCard({
  vsIndex,
  title = "You vs Index",
}: {
  vsIndex: VsIndexView | null;
  title?: string;
}) {
  if (!vsIndex) {
    return (
      <div className="card" style={{ padding: 16 }}>
        <strong>{title}</strong>
        <p className="muted" style={{ margin: "8px 0 0" }}>
          The Exchange XI Index will appear after stored prices are available.
        </p>
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <strong>{title}</strong>
        <span className={vsIndex.beating ? "up" : vsIndex.deltaPct < 0 ? "down" : "muted"}>
          {vsIndex.beating ? "Beating the index" : vsIndex.deltaPct < 0 ? "Behind the index" : "Level with the index"}
        </span>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
        Since {vsIndex.startDate}: you {formatPct(vsIndex.userReturnPct)} · index{" "}
        {formatPct(vsIndex.indexReturnPct)} · gap {formatPct(vsIndex.deltaPct)}
      </p>
    </div>
  );
}
