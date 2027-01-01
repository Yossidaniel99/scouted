import Link from "next/link";

export default function NotFound() {
  return (
    <div style={{ display: "grid", gap: 12, paddingTop: 24 }}>
      <h1 style={{ margin: 0 }}>Page not found</h1>
      <p className="muted">That Exchange XI page does not exist.</p>
      <Link href="/" className="lime-btn" style={{ width: "fit-content" }}>
        Back home
      </Link>
    </div>
  );
}
