import { describe, expect, it } from "vitest";
import { formatAmount, parseAmount } from "./amount";
import { anchorErrorName, describeError } from "./errors";
import {
  calcUserPosition,
  forecastDepositYield,
  previewShares,
  previewWithdraw,
  simulateVaultScenario,
  tickToPrice,
} from "./math";

describe("parseAmount / formatAmount", () => {
  it("парсит целые и дробные числа", () => {
    expect(parseAmount("10", 6)).toBe(10_000_000n);
    expect(parseAmount("2.5", 6)).toBe(2_500_000n);
    expect(parseAmount("0,000001", 6)).toBe(1n);
  });

  it("отклоняет неверный ввод и лишние знаки", () => {
    expect(() => parseAmount("abc", 6)).toThrow();
    expect(() => parseAmount("1.1234567", 6)).toThrow();
  });

  it("форматирует без лишних нулей и не теряет точность", () => {
    expect(formatAmount(1_500_000n, 6)).toBe("1.5");
    expect(formatAmount(1n, 6)).toBe("0.000001");
    expect(formatAmount(7_000_000n, 6)).toBe("7");
    expect(formatAmount(0n, 6)).toBe("0");
    expect(formatAmount(9_007_199_254_740_993n, 6)).toBe("9007199254.740993");
  });
});

describe("previewShares — та же формула, что deposit в lib.rs", () => {
  it("первый депозит 1:1 (без комиссии)", () => {
    expect(previewShares(250n, 0n, 0n)).toBe(250n);
  });

  it("учёт комиссии 1% (100 bps)", () => {
    expect(previewShares(100_000_000n, 0n, 0n, 100)).toBe(99_000_000n);
  });

  it("делит с округлением вниз", () => {
    expect(previewShares(2n, 3n, 2n)).toBe(1n);
  });

  it("после прибыли vault за те же токены выходит меньше shares", () => {
    expect(previewShares(110n, 1100n, 1000n)).toBe(100n);
  });
});

describe("previewWithdraw — та же формула, что withdraw в lib.rs", () => {
  it("делит с округлением вниз", () => {
    expect(previewWithdraw(2n, 2n, 3n)).toBe(1n);
  });

  it("после прибыли за shares выходит больше токенов", () => {
    expect(previewWithdraw(100n, 1100n, 1000n)).toBe(110n);
  });

  it("пустой vault — 0", () => {
    expect(previewWithdraw(5n, 0n, 0n)).toBe(0n);
  });
});

describe("describeError", () => {
  it("достаёт имя ошибки Anchor из объекта и логов", () => {
    expect(anchorErrorName({ error: { errorCode: { code: "InMarket", number: 6006 } } })).toBe("InMarket");
    expect(
      anchorErrorName({ message: "x", logs: ["Program log: AnchorError ... Error Code: ZeroAmount. Error Number: 6000."] })
    ).toBe("ZeroAmount");
  });

  it("переводит кастомные ошибки практики в понятный текст", () => {
    expect(describeError({ error: { errorCode: { code: "VaultPaused" } } })).toMatch(/паузу/);
    expect(describeError({ error: { errorCode: { code: "DepositTooSmall" } } })).toMatch(/минимального/);
    expect(describeError({ error: { errorCode: { code: "SharesRemaining" } } })).toMatch(/shares/);
    expect(describeError({ error: { errorCode: { code: "SwapLimitExceeded" } } })).toMatch(/50%/);
    expect(describeError({ error: { errorCode: { code: "WithdrawLocked" } } })).toMatch(/Cooldown/);
    expect(describeError({ error: { errorCode: { code: "InvalidPerformanceFee" } } })).toMatch(/50%/);
  });

  it("InMarket объясняет паузу", () => {
    expect(describeError({ error: { errorCode: { code: "InMarket" } } })).toMatch(/в рынке/);
  });

  it("отмена в кошельке и таймаут подтверждения", () => {
    expect(describeError({ code: 4001, message: "User rejected the request." })).toMatch(/отменили/);
    expect(
      describeError({ message: "Transaction was not confirmed in 30.00 seconds. It is unknown if it succeeded or failed." })
    ).toMatch(/могла пройти/);
  });

  it("0x1 токен-программы и 429 RPC", () => {
    expect(describeError({ message: "failed: custom program error: 0x1" })).toMatch(/токенов/);
    expect(describeError({ message: "429 Too Many Requests" })).toMatch(/лимит/);
  });
});

describe("calcUserPosition & tickToPrice", () => {
  it("считает прибыль (+25%) и долю в пуле", () => {
    const res = calcUserPosition(100n, 100n, 250n, 200n);
    expect(res.currentValue).toBe(125n);
    expect(res.pnl).toBe(25n);
    expect(res.pnlPct).toBeCloseTo(25, 4);
    expect(res.poolSharePct).toBeCloseTo(50, 4);
  });

  it("считает просадку (-10%)", () => {
    const res = calcUserPosition(100n, 100n, 90n, 100n);
    expect(res.currentValue).toBe(90n);
    expect(res.pnl).toBe(-10n);
    expect(res.pnlPct).toBeCloseTo(-10, 4);
  });

  it("при нулевых shares PnL = 0", () => {
    const res = calcUserPosition(0n, 100n, 1000n, 1000n);
    expect(res.currentValue).toBe(0n);
    expect(res.pnl).toBe(0n);
    expect(res.poolSharePct).toBe(0);
  });

  it("tickToPrice переводит тик 0 в цену 1.0", () => {
    expect(tickToPrice(0, 6, 6)).toBeCloseTo(1, 6);
    expect(tickToPrice(2231, 6, 6)).toBeGreaterThan(1.2);
    expect(tickToPrice(-2231, 6, 6)).toBeLessThan(0.85);
  });

  it("simulateVaultScenario корректно считает доли, комиссию и рост цены share", () => {
    const sim = simulateVaultScenario({
      aliceDeposit: 100,
      bobDeposit: 200,
      feePct: 1,
      yieldPct: 20,
    });
    expect(sim.feeCollected).toBeCloseTo(3, 4);
    expect(sim.tvlBeforeYield).toBeCloseTo(297, 4);
    expect(sim.tvlAfterYield).toBeCloseTo(356.4, 4);
    expect(sim.sharePriceAfter).toBeCloseTo(1.2, 4);
    expect(sim.aliceSharePct).toBeCloseTo(33.33, 1);
    expect(sim.bobSharePct).toBeCloseTo(66.67, 1);
    expect(sim.aliceOut).toBeCloseTo(118.8, 2);
    expect(sim.bobOut).toBeCloseTo(237.6, 2);
  });

  it("forecastDepositYield считает прогноз стоимости, комиссию и ROI", () => {
    const res = forecastDepositYield(100, 15, 100, 1.25); // 100 токенов, +15%, комиссия 1%, цена share 1.25
    expect(res.feeTokens).toBeCloseTo(1, 4);
    expect(res.netDeposit).toBeCloseTo(99, 4);
    expect(res.estimatedShares).toBeCloseTo(79.2, 4);
    expect(res.projectedValue).toBeCloseTo(113.85, 4);
    expect(res.netProfit).toBeCloseTo(13.85, 4);
    expect(res.effectiveRoiPct).toBeCloseTo(13.85, 2);
    expect(res.projectedSharePrice).toBeCloseTo(1.4375, 4);
  });
});

