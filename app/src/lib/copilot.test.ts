import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import {
  buildTourSteps,
  buildVaultSystemPrompt,
  localSmartFallback,
  parseCopilotReply,
  stripStreamingActionBlocks,
  type CopilotContext,
} from "./copilot";

const mockCtx: CopilotContext = {
  vault: {
    admin: new PublicKey("3vR22L1vDpqxrxrvx3CXqgixUeWsG24UFSE4griuznEe"),
    strategist: new PublicKey("3vR22L1vDpqxrxrvx3CXqgixUeWsG24UFSE4griuznEe"),
    decimals: 6,
    totalTokens: 136_000_000n,
    totalShares: 111_000_000n,
    inMarket: false,
    pairSet: false,
    positionOpen: false,
    tokenMintB: PublicKey.default,
    vaultTokenAccountB: PublicKey.default,
    positionNftMint: PublicKey.default,
    tokenBBalance: 0n,
    feeBps: 0,
    feeWallet: PublicKey.default,
    isPaused: false,
    minDeposit: 0n,
    feesCollectedA: 0n,
    feesCollectedB: 0n,
    withdrawLockupSecs: 0,
    performanceFeeBps: 0,
  },
  user: {
    sol: 4.9,
    tokens: 889_000_000n,
    shares: 111_000_000n,
    card: { deposited: 111_000_000n, shares: 111_000_000n, lastDepositTs: 0 },
  },
  walletAddress: "DVLNwcxcupYbgLwjnVnKBzvn5Wn1T8GB9f8phqKnCg6p",
  isAdmin: false,
  history: [],
};

describe("parseCopilotReply", () => {
  it("достаёт команды из ```action блоков и очищает текст", () => {
    const raw = `Вот кнопка для депозита:\n\`\`\`action\n{"type":"propose_deposit","amount":50}\n\`\`\`\n\`\`\`action\n{bad json\n\`\`\``;
    const res = parseCopilotReply(raw);
    expect(res.text).toBe("Вот кнопка для депозита:");
    expect(res.commands).toEqual([{ type: "propose_deposit", amount: 50 }]);
  });
});

describe("buildVaultSystemPrompt", () => {
  it("включает живой TVL, цену share и PnL пользователя", () => {
    const prompt = buildVaultSystemPrompt(mockCtx);
    expect(prompt).toContain("136");
    expect(prompt).toContain("1.2252");
    expect(prompt).toContain("22.52%");
  });
});

describe("localSmartFallback", () => {
  it("распознаёт промпт на депозит и считает shares", () => {
    const res = localSmartFallback("внеси 50 токенов", mockCtx);
    expect(res.commands.some((c) => c.type === "propose_deposit" && c.amount === 50)).toBe(true);
    expect(res.text).toContain("50");
  });

  it("распознаёт запрос на симулятор и устанавливает процент", () => {
    const res = localSmartFallback("покажи симулятор +60%", mockCtx);
    expect(res.commands).toContainEqual({ type: "set_simulator", params: { yieldPct: 60 } });
  });

  it("объясняет PnL подключённого пользователя", () => {
    const res = localSmartFallback("объясни мой pnl", mockCtx);
    expect(res.text).toContain("22.52%");
  });
});

describe("stripStreamingActionBlocks & buildTourSteps", () => {
  it("скрывает незавершённый ```action блок во время стриминга", () => {
    expect(stripStreamingActionBlocks("Привет! Вносим:\n```action\n{\"type\":\"propose")).toBe("Привет! Вносим:");
    expect(stripStreamingActionBlocks("Готово\n```act")).toBe("Готово");
    expect(stripStreamingActionBlocks("Обычный текст без команд")).toBe("Обычный текст без команд");
  });

  it("строит 5 шагов тура для обычного пользователя и 6 для админа", () => {
    const userTour = buildTourSteps(mockCtx);
    expect(userTour).toHaveLength(5);
    expect(userTour[0].spotlight).toBe("vault");
    expect(userTour[0].commentary).toContain("136");
    expect(userTour[0].commentary).toContain("1.2252");

    const adminTour = buildTourSteps({ ...mockCtx, isAdmin: true });
    expect(adminTour).toHaveLength(6);
    expect(adminTour.some((s) => s.spotlight === "admin")).toBe(true);
  });
});

