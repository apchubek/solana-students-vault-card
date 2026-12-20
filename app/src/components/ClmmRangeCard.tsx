import { EXPLORER, TOKEN_SYMBOL } from "../config";
import { formatAmount } from "../lib/amount";
import type { VaultView } from "../lib/vault";

interface Props {
  vault: VaultView;
}

const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

export function ClmmRangeCard({ vault }: Props) {
  const pos = vault.clmmPosition;
  const pLow = pos?.priceLower ?? 0.8;
  const pHigh = pos?.priceUpper ?? 1.25;
  const pCur = pos?.priceCurrent ?? 1.0;

  // Отображаем диапазон на шкале с небольшим запасом по краям (25% слева и справа)
  const span = Math.max(pHigh - pLow, 1e-6);
  const viewMin = pLow - span * 0.35;
  const viewMax = pHigh + span * 0.35;
  const toPct = (v: number) => Math.max(2, Math.min(98, ((v - viewMin) / (viewMax - viewMin)) * 100));

  const leftPct = toPct(pLow);
  const rightPct = toPct(pHigh);
  const curPct = toPct(pCur);
  const active = Boolean(vault.positionOpen && pos);

  return (
    <section className="card">
      <div className="card-header-row">
        <h2 style={{ marginBottom: 0 }}>
          Raydium CLMM — стратегия и диапазон
          {active ? (
            <span className={pos!.inRange ? "pill pill-deposit" : "badge"}>
              {pos!.inRange ? "В диапазоне (зарабатывает комиссии)" : "Вне диапазона"}
            </span>
          ) : vault.inMarket ? (
            <span className="badge">Средства в TOKEN_B (после swap)</span>
          ) : (
            <span className="pill">Сейф в покое (100% {TOKEN_SYMBOL})</span>
          )}
        </h2>
        <span className="muted small">
          Пара TOKEN_B: {vault.pairSet ? "подключена" : "не задана"}
        </span>
      </div>

      <div className="clmm-bar-wrap" aria-label="Диапазон цен Raydium CLMM">
        <div className="clmm-track">
          <div
            className={active ? (pos!.inRange ? "clmm-range active" : "clmm-range warn-bg") : "clmm-range idle"}
            style={{ left: `${leftPct}%`, width: `${Math.max(4, rightPct - leftPct)}%` }}
          />
          <div
            className={active ? "clmm-marker" : "clmm-marker idle"}
            style={{ left: `${curPct}%` }}
            title={`Текущая цена: ${pCur.toFixed(4)}`}
          />
        </div>
        <div className="clmm-labels">
          <span>Мин: {pLow.toFixed(4)}</span>
          <span>
            {active ? `Текущая цена: ${pCur.toFixed(4)}` : "Целевой коридор (пример: 0.80 — 1.25)"}
          </span>
          <span>Макс: {pHigh.toFixed(4)}</span>
        </div>
      </div>

      <dl className="stats" style={{ marginTop: 14, marginBottom: 0 }}>
        <div>
          <dt>Баланс TOKEN_B в vault</dt>
          <dd>{vault.pairSet ? formatAmount(vault.tokenBBalance, vault.decimals) : "—"}</dd>
        </div>
        <div>
          <dt>Тики позиции</dt>
          <dd>{pos ? `[${pos.tickLower}, ${pos.tickUpper}]` : "Нет активной позиции"}</dd>
        </div>
        <div>
          <dt>Position NFT / Пул</dt>
          <dd className="small">
            {vault.positionOpen ? (
              <>
                <a href={EXPLORER("address", vault.positionNftMint.toBase58())} target="_blank" rel="noreferrer">
                  NFT {short(vault.positionNftMint.toBase58())} ↗
                </a>
                {pos && (
                  <>
                    {" · "}
                    <a href={EXPLORER("address", pos.poolId.toBase58())} target="_blank" rel="noreferrer">
                      Pool ↗
                    </a>
                  </>
                )}
              </>
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

