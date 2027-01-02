import Link from "next/link";
import { formatPlayMoney, formatPct } from "@/lib/format";
import {
  marketPosParam,
  slotLabel,
  type AssignedLineup,
  type AssignedSlot,
} from "@/lib/lineup";
import type { HoldingView } from "@/lib/portfolio";

function scoutHref(slot: AssignedSlot<HoldingView>): string {
  const pos = marketPosParam(slot.positionGroup);
  return pos ? `/market?pos=${pos}` : "/market";
}

function MiniCard({ holding }: { holding: HoldingView }) {
  const glow =
    holding.pnl > 0
      ? "0 0 16px rgba(61, 214, 140, 0.85), 0 0 28px rgba(61, 214, 140, 0.35)"
      : holding.pnl < 0
        ? "0 0 16px rgba(255, 107, 122, 0.85), 0 0 28px rgba(255, 107, 122, 0.35)"
        : "0 8px 16px rgba(0,0,0,0.35)";
  const frame =
    holding.pnl > 0
      ? "linear-gradient(165deg, #9dffc4 0%, #1f8a52 45%, #0d3b24 100%)"
      : holding.pnl < 0
        ? "linear-gradient(165deg, #ffb3bb 0%, #a3283a 45%, #4a121a 100%)"
        : "linear-gradient(165deg, #f3d27a 0%, #c49a2a 42%, #6a4e12 100%)";

  return (
    <Link
      href={`/player/${holding.playerId}`}
      className="xi-mini-card"
      style={{ boxShadow: glow }}
      aria-label={`${holding.shortName} value ${formatPlayMoney(holding.value)}, P&L ${formatPlayMoney(holding.pnl)}`}
    >
      <span className="xi-mini-card-frame" style={{ background: frame }}>
        <span
          className="xi-mini-card-body"
          style={{
            background: `linear-gradient(180deg, ${holding.clubColor} 0%, #10141c 52%, #0a0d12 100%)`,
          }}
        >
          <span className="xi-mini-pos">{holding.position}</span>
          <span className="xi-mini-avatar" aria-hidden>
            {holding.initials}
          </span>
          <strong className="xi-mini-name">{holding.shortName}</strong>
          <span style={{ fontSize: 10, fontWeight: 800 }}>{formatPlayMoney(holding.value)}</span>
          <span
            className={holding.pnl > 0 ? "up" : holding.pnl < 0 ? "down" : "muted"}
            style={{ fontSize: 9, fontWeight: 800 }}
          >
            P&L {holding.pnl > 0 ? "+" : ""}
            {formatPlayMoney(holding.pnl)}
          </span>
          <span className="xi-mini-meta">{formatPct(holding.pnlPct)}</span>
        </span>
      </span>
    </Link>
  );
}

function EmptySlot({
  slot,
  scout,
}: {
  slot: AssignedSlot<HoldingView>;
  scout: boolean;
}) {
  const label = slot.role === "bench" ? "BENCH" : slotLabel(slot.positionGroup);
  if (!scout) {
    return (
      <div className="xi-empty-slot">
        <span>{label}</span>
      </div>
    );
  }
  return (
    <Link href={scoutHref(slot)} className="xi-empty-slot xi-empty-slot-cta">
      <span>{label}</span>
      <strong>Scout a player</strong>
    </Link>
  );
}

function SlotCell({
  slot,
  scout,
}: {
  slot: AssignedSlot<HoldingView>;
  scout: boolean;
}) {
  return slot.holding ? <MiniCard holding={slot.holding} /> : <EmptySlot slot={slot} scout={scout} />;
}

function rowSlots(lineup: AssignedLineup<HoldingView>, group: "FW" | "MF" | "DF" | "GK") {
  return lineup.starters.filter((slot) => slot.positionGroup === group);
}

export function LineupPitch({
  lineup,
  scoutEmpty = false,
}: {
  lineup: AssignedLineup<HoldingView>;
  scoutEmpty?: boolean;
}) {
  return (
    <div className="xi-pitch-wrap">
      <div className="xi-pitch" aria-label={`Starting XI in ${lineup.formation}`}>
        <div className="xi-pitch-markings" aria-hidden>
          <span className="xi-pitch-box xi-pitch-box-top" />
          <span className="xi-pitch-circle" />
          <span className="xi-pitch-halfway" />
          <span className="xi-pitch-box xi-pitch-box-bottom" />
        </div>
        {(["FW", "MF", "DF", "GK"] as const).map((group) => (
          <div key={group} className="xi-pitch-row" data-count={rowSlots(lineup, group).length}>
            {rowSlots(lineup, group).map((slot) => (
              <SlotCell key={slot.slotId} slot={slot} scout={scoutEmpty} />
            ))}
          </div>
        ))}
      </div>
      <div className="xi-bench">
        <div className="xi-bench-label">Bench · 4</div>
        <div className="xi-bench-row">
          {lineup.bench.map((slot) => (
            <SlotCell key={slot.slotId} slot={slot} scout={scoutEmpty} />
          ))}
        </div>
      </div>
    </div>
  );
}
