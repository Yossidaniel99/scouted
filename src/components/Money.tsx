import { formatPlayMoney, formatPlayMoneyPrecise, playMoneyTitle } from "@/lib/format";

export function Money({
  coins,
  precise = false,
}: {
  coins: number;
  precise?: boolean;
}) {
  return (
    <span title={playMoneyTitle(coins)}>
      {precise ? formatPlayMoneyPrecise(coins) : formatPlayMoney(coins)}
    </span>
  );
}
