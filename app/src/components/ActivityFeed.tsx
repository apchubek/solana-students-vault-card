import { useMemo, useState } from "react";
import { EXPLORER, TOKEN_SYMBOL } from "../config";
import { formatAmount } from "../lib/amount";
import {
  filterHistory,
  historyToCsv,
  type HistoryActionFilter,
  type VaultHistoryItem,
} from "../lib/history";

interface Props {
  items: VaultHistoryItem[];
  decimals: number;
  loading: boolean;
  error?: string;
  walletAddress?: string;
}

const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

const formatTime = (ts: number) =>
  new Date(ts * 1000).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

const FILTER_OPTIONS: { id: HistoryActionFilter; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "deposit", label: "Депозит" },
  { id: "withdraw", label: "Вывод" },
  { id: "yield", label: "Доходность" },
  { id: "other", label: "Прочие" },
];

export function ActivityFeed({ items, decimals, loading, error, walletAddress }: Props) {
  const [actionFilter, setActionFilter] = useState<HistoryActionFilter>("all");
  const [onlyMine, setOnlyMine] = useState(false);

  const effectiveOnlyMine = Boolean(onlyMine && walletAddress);

  const filtered = useMemo(
    () =>
      filterHistory(items, {
        action: actionFilter,
        onlyMine: effectiveOnlyMine,
        walletAddress,
      }),
    [items, actionFilter, effectiveOnlyMine, walletAddress]
  );

  const downloadCsv = () => {
    if (filtered.length === 0) return;
    // BOM (\uFEFF) нужен, чтобы Excel корректно открывал кириллицу в UTF-8
    const csv = `\uFEFF${historyToCsv(filtered, decimals)}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateTag = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `simple-vault-history-${dateTag}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const hasFilters = actionFilter !== "all" || effectiveOnlyMine;

  return (
    <section className="card">
      <div className="card-header-row">
        <div>
          <h2 style={{ marginBottom: 2 }}>История транзакций (Devnet)</h2>
          <p className="muted small">
            Показано {filtered.length} из {items.length}
            {loading ? " · загрузка из блокчейна…" : ""}
          </p>
        </div>
        <button
          type="button"
          className="ghost small-btn"
          disabled={filtered.length === 0}
          onClick={downloadCsv}
        >
          Скачать отчёт CSV ({filtered.length})
        </button>
      </div>

      <div className="feed-toolbar">
        <div className="feed-filter-pills" role="group" aria-label="Фильтр по типу операции">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={actionFilter === opt.id ? "chip-btn chip-active" : "chip-btn"}
              onClick={() => setActionFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <label
          className={`mine-toggle ${!walletAddress ? "disabled" : ""}`}
          title={walletAddress ? "Показать только транзакции подключённого кошелька" : "Сначала подключите кошелёк"}
        >
          <input
            type="checkbox"
            checked={effectiveOnlyMine}
            disabled={!walletAddress}
            onChange={(e) => setOnlyMine(e.target.checked)}
          />
          <span>Только мои транзакции</span>
        </label>
      </div>

      {error && <p className="status error">{error}</p>}

      {!loading && items.length === 0 && !error && (
        <p className="muted">Транзакций для этого vault пока не найдено.</p>
      )}

      {!loading && items.length > 0 && filtered.length === 0 && (
        <div className="note" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <span>По выбранным фильтрам транзакций не найдено.</span>
          {hasFilters && (
            <button
              type="button"
              className="ghost small-btn"
              onClick={() => {
                setActionFilter("all");
                setOnlyMine(false);
              }}
            >
              Сбросить фильтры
            </button>
          )}
        </div>
      )}

      {filtered.length > 0 && (
        <div className="feed-wrap">
          <table className="feed-table">
            <thead>
              <tr>
                <th>Событие</th>
                <th>Сумма</th>
                <th>TVL / Shares</th>
                <th>Цена Share</th>
                <th>Участник</th>
                <th>Время</th>
                <th>Tx</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.signature}>
                  <td>
                    <span className={`pill pill-${item.action}`}>{item.label}</span>
                  </td>
                  <td className="num">
                    {item.amount !== undefined ? `${formatAmount(item.amount, decimals)} ${TOKEN_SYMBOL}` : "—"}
                  </td>
                  <td className="num small">
                    {item.totalTokens !== undefined && item.totalShares !== undefined
                      ? `${formatAmount(item.totalTokens, decimals)} / ${formatAmount(item.totalShares, 6)}`
                      : "—"}
                  </td>
                  <td className="num">{item.sharePrice !== undefined ? item.sharePrice.toFixed(4) : "—"}</td>
                  <td className="mono small">
                    {item.user ? (
                      <>
                        {short(item.user)}
                        {walletAddress && item.user === walletAddress && <span className="mine-tag">вы</span>}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="muted small">{formatTime(item.timestamp)}</td>
                  <td>
                    <a href={EXPLORER("tx", item.signature)} target="_blank" rel="noreferrer">
                      Explorer ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
