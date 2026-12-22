import { describe, expect, it } from "vitest";
import {
  buildChartSeries,
  filterHistory,
  historyToCsv,
  parseLogsToHistoryItem,
  type VaultHistoryItem,
} from "./history";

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

describe("filterHistory & historyToCsv", () => {
  const sample: VaultHistoryItem[] = [
    {
      signature: "sig1",
      timestamp: 1700000000,
      action: "deposit",
      label: "Депозит",
      user: "AliceWallet",
      amount: 100_000_000n,
      totalTokens: 100_000_000n,
      totalShares: 100_000_000n,
      sharePrice: 1,
    },
    {
      signature: "sig2",
      timestamp: 1700000100,
      action: "yield",
      label: "Доходность (+Yield)",
      user: "AdminWallet",
      amount: 25_000_000n,
      totalTokens: 125_000_000n,
      totalShares: 100_000_000n,
      sharePrice: 1.25,
    },
    {
      signature: "sig3",
      timestamp: 1700000200,
      action: "withdraw",
      label: "Вывод",
      user: "BobWallet",
      amount: 50_000_000n,
      totalTokens: 75_000_000n,
      totalShares: 60_000_000n,
      sharePrice: 1.25,
    },
  ];

  it("фильтрует по типу операции и по кошельку пользователя", () => {
    expect(filterHistory(sample, { action: "deposit", onlyMine: false }).map((i) => i.signature)).toEqual(["sig1"]);
    expect(filterHistory(sample, { action: "yield", onlyMine: false }).map((i) => i.signature)).toEqual(["sig2"]);
    expect(
      filterHistory(sample, { action: "all", onlyMine: true, walletAddress: "AliceWallet" }).map((i) => i.signature)
    ).toEqual(["sig1"]);
    expect(filterHistory(sample, { action: "withdraw", onlyMine: true, walletAddress: "AliceWallet" })).toEqual([]);
  });

  it("экспортирует историю в валидный CSV с заголовками", () => {
    const csv = historyToCsv(sample.slice(0, 2), 6);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("timestamp_iso,action,label,amount,total_tokens,total_shares,share_price,user,signature");
    expect(lines[1]).toContain(",deposit,Депозит,100,100,100,1.000000,AliceWallet,sig1");
    expect(lines[2]).toContain(",yield,Доходность (+Yield),25,125,100,1.250000,AdminWallet,sig2");
  });
});

