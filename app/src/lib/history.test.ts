import { describe, expect, it } from "vitest";
import { buildChartSeries, parseLogsToHistoryItem, type VaultHistoryItem } from "./history";

describe("parseLogsToHistoryItem", () => {
  it("парсит legacy-лог Deposit с total_tokens и total_shares", () => {
    const item = parseLogsToHistoryItem(
      [
        "Program GTNevcsACWZWWH1PMYbKmtcZCS5NJfgqUGnjNunqwNfT invoke [1]",
        "Program log: Instruction: Deposit",
        "Program log: Deposit: 100000000 tokens -> 100000000 shares (total_tokens=150000000, total_shares=100000000)",
      ],
      "sig1",
      1700000000,
      6
    );
    expect(item).not.toBeNull();
    expect(item?.action).toBe("deposit");
    expect(item?.tvl).toBe(150);
    expect(item?.sharePrice).toBe(1.5);
  });

  it("парсит InitializeVault как стартовую точку", () => {
    const item = parseLogsToHistoryItem(
      ["Program log: Instruction: InitializeVault"],
      "sig0",
      1700000000,
      6
    );
    expect(item?.action).toBe("initialize");
    expect(item?.sharePrice).toBe(1);
    expect(item?.tvl).toBe(0);
  });

  it("парсит DistributeYield в категорию yield", () => {
    const item = parseLogsToHistoryItem(
      ["Program log: Instruction: DistributeYield"],
      "sigY",
      1700000050,
      6
    );
    expect(item?.action).toBe("yield");
    expect(item?.label).toMatch(/Доходность/);
  });
});

describe("buildChartSeries", () => {
  it("сортирует по времени и делает timestamps строго возрастающими", () => {
    const items: VaultHistoryItem[] = [
      { signature: "b", timestamp: 100, action: "deposit", label: "Депозит", sharePrice: 1.2, tvl: 120 },
      { signature: "a", timestamp: 100, action: "initialize", label: "Инициализация", sharePrice: 1.0, tvl: 0 },
      { signature: "c", timestamp: 105, action: "withdraw", label: "Вывод", sharePrice: 1.2, tvl: 60 },
    ];
    const price = buildChartSeries(items, "price");
    expect(price.map((p) => p.time)).toEqual([100, 101, 105]);
    const tvl = buildChartSeries(items, "tvl");
    expect(tvl.map((p) => p.value)).toEqual([120, 0, 60]);
  });
});

