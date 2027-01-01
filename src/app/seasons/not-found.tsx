import Link from "next/link";

export default function SeasonNotFound() {
  return (
    <div style={{ display: "grid", gap: 12, paddingTop: 24 }}>
      <h1 style={{ margin: 0 }}>Season not found</h1>
      <p className="muted">That season board is not on Exchange XI.</p>
      <Link href="/seasons" className="lime-btn" style={{ width: "fit-content" }}>
        Back to seasons
      </Link>
    </div>
  );
}
