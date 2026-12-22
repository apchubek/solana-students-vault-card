// Те же формулы, что в контракте (lib.rs), для подсказки «сколько получите»,
// расчёта PnL пользователя и пересчёта тиков Raydium CLMM в цену.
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

export interface UserPositionStats {
  currentValue: bigint;
  pnl: bigint;
  pnlPct: number;
  poolSharePct: number;
}

/** Считает текущую стоимость, PnL (прибыль/убыток) и долю пользователя в пуле. */
export function calcUserPosition(
  userShares: bigint,
  cardDeposited: bigint,
  totalTokens: bigint,
  totalShares: bigint
): UserPositionStats {
  const currentValue = previewWithdraw(userShares, totalTokens, totalShares);
  const poolSharePct = totalShares > 0n ? (Number(userShares) / Number(totalShares)) * 100 : 0;
  if (userShares === 0n || cardDeposited <= 0n) {
    return { currentValue, pnl: 0n, pnlPct: 0, poolSharePct };
  }
  const pnl = currentValue - cardDeposited;
  const pnlPct = (Number(pnl) / Number(cardDeposited)) * 100;
  return { currentValue, pnl, pnlPct, poolSharePct };
}

/** Переводит индекс тика Raydium CLMM в цену (token_1 за 1 token_0). */
export function tickToPrice(tick: number, decimals0 = 6, decimals1 = 6): number {
  return Math.pow(1.0001, tick) * Math.pow(10, decimals0 - decimals1);
}

export interface SimulationInput {
  aliceDeposit: number; // в целых токенах
  bobDeposit: number;
  feePct: number; // 0..10%
  yieldPct: number; // -50..+100%
}

export interface SimulationResult {
  feeCollected: number;
  tvlBeforeYield: number;
  tvlAfterYield: number;
  totalShares: number;
  sharePriceBefore: number;
  sharePriceAfter: number;
  aliceShares: number;
  bobShares: number;
  aliceSharePct: number;
  bobSharePct: number;
  aliceOut: number;
  bobOut: number;
  aliceNetPnl: number;
  bobNetPnl: number;
}

/** Моделирует полный цикл vault (Алиса + Боб + комиссия + доходность стратегии) по формулам контракта. */
export function simulateVaultScenario(input: SimulationInput): SimulationResult {
  const DEC = 6;
  const UNIT = 1_000_000n;
  const toRaw = (n: number) => BigInt(Math.max(0, Math.round(n))) * UNIT;
  const toNum = (raw: bigint) => Number(raw) / 10 ** DEC;

  const feeBps = Math.max(0, Math.min(1000, Math.round(input.feePct * 100)));
  const aRaw = toRaw(input.aliceDeposit);
  const bRaw = toRaw(input.bobDeposit);

  const aFee = (aRaw * BigInt(feeBps)) / 10_000n;
  const aNet = aRaw - aFee;
  const aShares = previewShares(aRaw, 0n, 0n, feeBps);

  let tvl = aNet;
  let totalShares = aShares;

  const bFee = (bRaw * BigInt(feeBps)) / 10_000n;
  const bNet = bRaw - bFee;
  const bShares = previewShares(bRaw, tvl, totalShares, feeBps);

  tvl += bNet;
  totalShares += bShares;

  const feeCollected = toNum(aFee + bFee);
  const tvlBeforeYield = toNum(tvl);
  const sharePriceBefore = totalShares > 0n ? Number(tvl) / Number(totalShares) : 1;

  // Применяем доходность/убыток стратегии к общему балансу сейфа (как sync_vault)
  const yieldScale = BigInt(Math.round((100 + input.yieldPct) * 100));
  const tvlAfterRaw = (tvl * yieldScale) / 10_000n;
  const tvlAfterYield = toNum(tvlAfterRaw);
  const sharePriceAfter = totalShares > 0n ? Number(tvlAfterRaw) / Number(totalShares) : 1;

  const aOutRaw = previewWithdraw(aShares, tvlAfterRaw, totalShares);
  const bOutRaw = previewWithdraw(bShares, tvlAfterRaw, totalShares);

  const aliceOut = toNum(aOutRaw);
  const bobOut = toNum(bOutRaw);

  return {
    feeCollected,
    tvlBeforeYield,
    tvlAfterYield,
    totalShares: toNum(totalShares),
    sharePriceBefore,
    sharePriceAfter,
    aliceShares: toNum(aShares),
    bobShares: toNum(bShares),
    aliceSharePct: totalShares > 0n ? (Number(aShares) / Number(totalShares)) * 100 : 0,
    bobSharePct: totalShares > 0n ? (Number(bShares) / Number(totalShares)) * 100 : 0,
    aliceOut,
    bobOut,
    aliceNetPnl: aliceOut - input.aliceDeposit,
    bobNetPnl: bobOut - input.bobDeposit,
  };
}

export interface YieldForecast {
  depositAmount: number;
  feeTokens: number;
  netDeposit: number;
  estimatedShares: number;
  projectedValue: number;
  netProfit: number;
  effectiveRoiPct: number;
  projectedSharePrice: number;
}

/** Рассчитывает прогноз стоимости депозита после доходности стратегии (с учётом комиссии vault и курса share). */
export function forecastDepositYield(
  depositAmount: number,
  expectedYieldPct: number,
  feeBps: number,
  currentSharePrice: number
): YieldForecast {
  const safeDeposit = Number.isFinite(depositAmount) && depositAmount > 0 ? depositAmount : 0;
  const safePrice = Number.isFinite(currentSharePrice) && currentSharePrice > 0 ? currentSharePrice : 1;
  const safeFeeBps = Math.max(0, Math.min(10_000, feeBps));
  const safeYield = Number.isFinite(expectedYieldPct) ? Math.max(-99, expectedYieldPct) : 0;

  const feeTokens = (safeDeposit * safeFeeBps) / 10_000;
  const netDeposit = Math.max(0, safeDeposit - feeTokens);
  const estimatedShares = netDeposit / safePrice;
  const multiplier = 1 + safeYield / 100;
  const projectedSharePrice = safePrice * multiplier;
  const projectedValue = netDeposit * multiplier;
  const netProfit = projectedValue - safeDeposit;
  const effectiveRoiPct = safeDeposit > 0 ? (netProfit / safeDeposit) * 100 : 0;

  return {
    depositAmount: safeDeposit,
    feeTokens,
    netDeposit,
    estimatedShares,
    projectedValue,
    netProfit,
    effectiveRoiPct,
    projectedSharePrice,
  };
}
