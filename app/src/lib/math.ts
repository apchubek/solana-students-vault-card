// Те же формулы, что в контракте (lib.rs), для подсказки «сколько получите».
// Деление целочисленное, с округлением вниз — как u128 в Rust.

/** deposit: сколько shares напечатает контракт за `amount` токенов с учётом комиссии `feeBps`. */
export function previewShares(
  amount: bigint,
  totalTokens: bigint,
  totalShares: bigint,
  feeBps = 0
): bigint {
  const fee = (amount * BigInt(feeBps)) / 10_000n;
  const netAmount = amount - fee;
  if (netAmount <= 0n) return 0n;
  if (totalShares === 0n || totalTokens === 0n) return netAmount; // первый депозит 1:1 от net_amount
  return (netAmount * totalShares) / totalTokens;
}

/** withdraw: сколько токенов отдаст контракт за `shares`. */
export function previewWithdraw(shares: bigint, totalTokens: bigint, totalShares: bigint): bigint {
  if (totalShares === 0n) return 0n;
  return (shares * totalTokens) / totalShares;
}

