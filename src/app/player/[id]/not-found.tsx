import Link from "next/link";

export default function PlayerNotFound() {
  return (
    <div style={{ display: "grid", gap: 12, paddingTop: 24 }}>
      <h1 style={{ margin: 0 }}>Player not found</h1>
      <p className="muted">That ticker is not on the Exchange XI market.</p>
      <Link href="/market" className="lime-btn" style={{ width: "fit-content" }}>
        Back to market
      </Link>
    </div>
  );
}
