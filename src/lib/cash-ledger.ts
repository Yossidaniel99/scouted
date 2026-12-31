import { asNumber, sql, withTransaction } from "./db";
import { round6 } from "./format";

export type LedgerKind = "start" | "bonus" | "deposit" | "withdraw";

export async function bonusNetFor(userId: number): Promise<number> {
  const rows = await sql<{ net: string | number | null }>(
    `select coalesce(sum(
       case
         when kind in ('bonus', 'deposit') then amount
         when kind = 'withdraw' then -amount
         else 0
       end
     ), 0) as net
     from cash_ledger
     where user_id = $1`,
    [userId],
  );
  return round6(asNumber(rows[0]?.net ?? 0));
}

export async function creditBonus(input: {
  userId: number;
  amount: number;
  note?: string;
  kind?: Exclude<LedgerKind, "start" | "withdraw">;
}): Promise<void> {
  const amount = round6(input.amount);
  if (!(amount > 0)) throw new Error("Bonus amount must be positive");
  const kind = input.kind ?? "bonus";
  await withTransaction(async (tx) => {
    await tx.query("select id from users where id = $1 for update", [input.userId]);
    await tx.query(
      `insert into cash_ledger (user_id, kind, amount, note)
       values ($1, $2, $3, $4)`,
      [input.userId, kind, amount, input.note ?? null],
    );
    await tx.query("update users set cash = cash + $2 where id = $1", [input.userId, amount]);
  });
}
