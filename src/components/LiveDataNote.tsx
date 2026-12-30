export function LiveDataNote({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p
      className="chip"
      style={{ width: "fit-content", color: "var(--gold)", borderColor: "#3a3320" }}
    >
      Live data loading
    </p>
  );
}
