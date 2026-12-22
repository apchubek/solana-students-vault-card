import { BorshCoder, EventParser, type Idl } from "@coral-xyz/anchor";
import type { UTCTimestamp } from "lightweight-charts";
import idl from "../idl/simple_vault.json";
import { PROGRAM_ID } from "../config";
import { formatAmount } from "./amount";
import { connection, vaultPda } from "./vault";

export type VaultAction =
  | "initialize"
  | "deposit"
  | "withdraw"
  | "yield"
  | "collect_fees"
  | "sync_vault"
  | "other";

export type HistoryActionFilter = "all" | "deposit" | "withdraw" | "yield" | "other";

export interface VaultHistoryItem {
  signature: string;
  timestamp: number; // unix seconds
  action: VaultAction;
  label: string;
  user?: string;
  amount?: bigint;
  totalTokens?: bigint;
  totalShares?: bigint;
  sharePrice?: number;
  tvl?: number;
}

export interface ChartPoint {
  time: UTCTimestamp;
  value: number;
}

const ACTION_LABELS: Record<string, { action: VaultAction; label: string }> = {
  initialize: { action: "initialize", label: "Инициализация" },
  InitializeVault: { action: "initialize", label: "Инициализация" },
  deposit: { action: "deposit", label: "Депозит" },
  Deposit: { action: "deposit", label: "Депозит" },
  withdraw: { action: "withdraw", label: "Вывод" },
  Withdraw: { action: "withdraw", label: "Вывод" },
  WithdrawAll: { action: "withdraw", label: "Вывод всего" },
  yield: { action: "yield", label: "Доходность (+Yield)" },
  DistributeYield: { action: "yield", label: "Доходность (+Yield)" },
  collect_fees: { action: "collect_fees", label: "Сбор комиссий" },
  CollectFees: { action: "collect_fees", label: "Сбор комиссий" },
  sync_vault: { action: "sync_vault", label: "Sync Vault" },
  SyncVault: { action: "sync_vault", label: "Sync Vault" },
  SetFeeWallet: { action: "other", label: "Настройка fee_wallet" },
  SetDepositConfig: { action: "other", label: "Настройка депозита" },
  SetPaused: { action: "other", label: "Пауза" },
  SetMinDeposit: { action: "other", label: "Мин. депозит" },
  set_lockup: { action: "other", label: "Настройка Lockup" },
  SetLockup: { action: "other", label: "Настройка Lockup" },
  set_performance_fee: { action: "other", label: "Настройка Perf. Fee" },
  SetPerformanceFee: { action: "other", label: "Настройка Perf. Fee" },
  set_strategist: { action: "other", label: "Смена стратега" },
  SetStrategist: { action: "other", label: "Смена стратега" },
  transfer_admin: { action: "other", label: "Смена админа" },
  TransferAdmin: { action: "other", label: "Смена админа" },
  Swap: { action: "other", label: "Raydium Swap" },
  OpenPosition: { action: "other", label: "Открытие позиции" },
  ClosePosition: { action: "other", label: "Закрытие позиции" },
};

const coder = new BorshCoder(idl as Idl);
const eventParser = new EventParser(PROGRAM_ID, coder);

function toBig(val: any): bigint {
  return BigInt(val.toString());
}

/** Разбирает логи одной транзакции: сначала ищет Anchor `VaultSnapshotEvent`, иначе читает `Instruction: ...`. */
export function parseLogsToHistoryItem(
  logs: string[] | null | undefined,
  signature: string,
  blockTime: number,
  decimals: number,
  expectedVault?: string
): VaultHistoryItem | null {
  if (!logs || logs.length === 0) return null;

  for (const ev of eventParser.parseLogs(logs)) {
    if (ev.name !== "VaultSnapshotEvent" && ev.name !== "vaultSnapshotEvent") continue;
    const d = ev.data as any;
    const vaultStr = d.vault?.toBase58 ? d.vault.toBase58() : String(d.vault ?? "");
    if (expectedVault && vaultStr && vaultStr !== expectedVault) continue;

    const rawAction = String(d.action ?? "other");
    const mapped = ACTION_LABELS[rawAction] ?? { action: "other" as VaultAction, label: rawAction };
    const totalTokens = toBig(d.totalTokens ?? d.total_tokens ?? 0);
    const totalShares = toBig(d.totalShares ?? d.total_shares ?? 0);
    const amount = toBig(d.amount ?? 0);
    const ts = Number(d.timestamp ?? blockTime) || blockTime;
    const userStr = d.user?.toBase58 ? d.user.toBase58() : d.user ? String(d.user) : undefined;

    const scale = 10 ** decimals;
    const tvl = Number(totalTokens) / scale;
    const sharePrice = totalShares > 0n ? Number(totalTokens) / Number(totalShares) : 1;

    return {
      signature,
      timestamp: ts,
      action: mapped.action,
      label: mapped.label,
      user: userStr,
      amount,
      totalTokens,
      totalShares,
      sharePrice,
      tvl,
    };
  }

  // Fallback для транзакций, выполненных до добавления Anchor-событий
  const ixLine = logs.find((l) => l.includes("Program log: Instruction: "));
  if (!ixLine) return null;
  const ixName = ixLine.split("Program log: Instruction: ")[1]?.trim() ?? "";
  if (ixName === "CreateUserCard") return null; // не загромождаем график пустыми карточками
  const mapped = ACTION_LABELS[ixName] ?? { action: "other" as VaultAction, label: ixName };

  // Пробуем достать total_tokens и total_shares из текстовых логов Deposit/Withdraw
  const stateMatch = logs.join("\n").match(/total_tokens=(\d+),\s*total_shares=(\d+)/);
  if (stateMatch) {
    const totalTokens = BigInt(stateMatch[1]);
    const totalShares = BigInt(stateMatch[2]);
    return {
      signature,
      timestamp: blockTime,
      action: mapped.action,
      label: mapped.label,
      totalTokens,
      totalShares,
      tvl: Number(totalTokens) / 10 ** decimals,
      sharePrice: totalShares > 0n ? Number(totalTokens) / Number(totalShares) : 1,
    };
  }

  return {
    signature,
    timestamp: blockTime,
    action: mapped.action,
    label: mapped.label,
    ...(mapped.action === "initialize"
      ? { totalTokens: 0n, totalShares: 0n, tvl: 0, sharePrice: 1 }
      : {}),
  };
}

/** Превращает историю в серию точек со строго возрастающим временем для TradingView lightweight-charts. */
export function buildChartSeries(items: VaultHistoryItem[], mode: "price" | "tvl"): ChartPoint[] {
  const sorted = [...items]
    .filter((i) => (mode === "price" ? i.sharePrice !== undefined : i.tvl !== undefined))
    .sort((a, b) => a.timestamp - b.timestamp);

  const out: ChartPoint[] = [];
  let lastTime = 0;
  for (const item of sorted) {
    const rawVal = mode === "price" ? item.sharePrice! : item.tvl!;
    const t = item.timestamp > lastTime ? item.timestamp : lastTime + 1;
    lastTime = t;
    out.push({ time: t as UTCTimestamp, value: rawVal });
  }
  return out;
}

export interface HistoryFilterOptions {
  action: HistoryActionFilter;
  onlyMine: boolean;
  walletAddress?: string;
}

/** Фильтрует историю транзакций по типу операции и по текущему кошельку пользователя. */
export function filterHistory(items: VaultHistoryItem[], opts: HistoryFilterOptions): VaultHistoryItem[] {
  return items.filter((item) => {
    if (opts.onlyMine) {
      if (!opts.walletAddress || item.user !== opts.walletAddress) return false;
    }
    if (opts.action === "all") return true;
    if (opts.action === "deposit") return item.action === "deposit";
    if (opts.action === "withdraw") return item.action === "withdraw";
    if (opts.action === "yield") return item.action === "yield" || item.action === "collect_fees";
    return item.action === "initialize" || item.action === "sync_vault" || item.action === "other";
  });
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Формирует CSV-отчёт по отфильтрованной истории транзакций vault. */
export function historyToCsv(items: VaultHistoryItem[], decimals: number): string {
  const header = [
    "timestamp_iso",
    "action",
    "label",
    "amount",
    "total_tokens",
    "total_shares",
    "share_price",
    "user",
    "signature",
  ];
  const rows = items.map((item) => [
    new Date(item.timestamp * 1000).toISOString(),
    item.action,
    item.label,
    item.amount !== undefined ? formatAmount(item.amount, decimals) : "",
    item.totalTokens !== undefined ? formatAmount(item.totalTokens, decimals) : "",
    item.totalShares !== undefined ? formatAmount(item.totalShares, 6) : "",
    item.sharePrice !== undefined ? item.sharePrice.toFixed(6) : "",
    item.user ?? "",
    item.signature,
  ]);

  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

const txCache = new Map<string, VaultHistoryItem | null>();

/** Загружает историю транзакций vault из devnet и декодирует события (с кэшем по signature). */
export async function loadVaultHistory(decimals: number, limit = 25): Promise<VaultHistoryItem[]> {
  const sigs = await connection.getSignaturesForAddress(vaultPda, { limit });
  const okSigs = sigs.filter((s) => s.err === null);
  if (okSigs.length === 0) return [];

  const expectedVault = vaultPda.toBase58();
  const missing = okSigs.filter((s) => !txCache.has(`${expectedVault}:${s.signature}`));

  // getTransaction (в отличие от batch getTransactions) в @solana/web3.js сам делает retry при 429
  for (const sigInfo of missing) {
    const tx = await connection.getTransaction(sigInfo.signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
    const blockTime = tx?.blockTime ?? sigInfo.blockTime ?? Math.floor(Date.now() / 1000);
    const parsed = parseLogsToHistoryItem(
      tx?.meta?.logMessages,
      sigInfo.signature,
      blockTime,
      decimals,
      expectedVault
    );
    txCache.set(`${expectedVault}:${sigInfo.signature}`, parsed);
  }

  const items: VaultHistoryItem[] = [];
  for (const sigInfo of okSigs) {
    const item = txCache.get(`${expectedVault}:${sigInfo.signature}`);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.timestamp - a.timestamp);
}

