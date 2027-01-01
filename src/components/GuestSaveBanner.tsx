import Link from "next/link";

export function GuestSaveBanner({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div
      className="card"
      style={{
        padding: "12px 14px",
        display: "flex",
        justifyContent: "space-between",
        gap: 12,
        alignItems: "center",
      }}
    >
      <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.4 }}>
        Guest progress stays on this device. Sign in with Google or a username
        to keep it if you switch phones or browsers.
      </p>
      <Link href="/signin" className="chip" data-active="true">
        Save
      </Link>
    </div>
  );
}
