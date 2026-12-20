import { EXPLORER, TOKEN_SYMBOL } from "../config";
import { formatAmount } from "../lib/amount";
import type { VaultHistoryItem } from "../lib/history";

interface Props {
  items: VaultHistoryItem[];
  decimals: number;
  loading: boolean;
  error?: string;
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

export function ActivityFeed({ items, decimals, loading, error }: Props) {
  return (
    <section className="card">
      <div className="card-header-row">
        <h2 style={{ marginBottom: 0 }}>История транзакций (Devnet)</h2>
        {loading && <span className="muted small">Загрузка из блокчейна…</span>}
      </div>

      {error && <p className="status error">{error}</p>}

      {!loading && items.length === 0 && !error && (
        <p className="muted">Транзакций для этого vault пока не найдено.</p>
      )}

      {items.length > 0 && (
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
              {items.map((item) => (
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
                  <td className="mono small">{item.user ? short(item.user) : "—"}</td>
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

