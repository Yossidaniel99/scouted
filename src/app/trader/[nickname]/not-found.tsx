import Link from "next/link";

export default function TraderNotFound() {
  return (
    <div style={{ display: "grid", gap: 12, paddingTop: 24 }}>
      <h1 style={{ margin: 0 }}>Trader not found</h1>
      <p className="muted">That scout is not on the Exchange XI boards.</p>
      <Link href="/leaderboard" className="lime-btn" style={{ width: "fit-content" }}>
        Back to ranks
      </Link>
    </div>
  );
}
