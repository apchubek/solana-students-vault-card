import { useEffect, useMemo, useState } from "react";
import type { PublicKey } from "@solana/web3.js";
import { EXPLORER, PROGRAM_ID, TOKEN_MINT, TOKEN_SYMBOL } from "../config";
import { simulateVaultScenario, type SimulationInput } from "../lib/math";
import { cardPda, shareMintPda, vaultPda, vaultTokensPda } from "../lib/vault";

interface Props {
  walletKey?: PublicKey;
  externalSim?: Partial<SimulationInput> & { nonce: number };
}

const short = (k: string) => `${k.slice(0, 6)}…${k.slice(-6)}`;

export function LearnSimulator({ walletKey, externalSim }: Props) {
  const [aliceDeposit, setAliceDeposit] = useState(100);
  const [bobDeposit, setBobDeposit] = useState(200);
  const [feePct, setFeePct] = useState(1);
  const [yieldPct, setYieldPct] = useState(25);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!externalSim) return;
    if (externalSim.aliceDeposit !== undefined) setAliceDeposit(externalSim.aliceDeposit);
    if (externalSim.bobDeposit !== undefined) setBobDeposit(externalSim.bobDeposit);
    if (externalSim.feePct !== undefined) setFeePct(externalSim.feePct);
    if (externalSim.yieldPct !== undefined) setYieldPct(externalSim.yieldPct);
  }, [externalSim]);

  const sim = useMemo(
    () => simulateVaultScenario({ aliceDeposit, bobDeposit, feePct, yieldPct }),
    [aliceDeposit, bobDeposit, feePct, yieldPct]
  );

  const pdas = useMemo(() => {
    const list = [
      { name: "Program ID", seeds: "Anchor deploy ID", address: PROGRAM_ID.toBase58() },
      { name: `${TOKEN_SYMBOL} Mint`, seeds: "SPL Token Mint", address: TOKEN_MINT.toBase58() },
      { name: "VaultState PDA", seeds: '["vault", token_mint]', address: vaultPda.toBase58() },
      { name: "VaultTokenAccount PDA", seeds: '["vault_tokens", token_mint]', address: vaultTokensPda.toBase58() },
      { name: "ShareMint PDA", seeds: '["share_mint", token_mint]', address: shareMintPda.toBase58() },
    ];
    if (walletKey) {
      list.push({
        name: "Моя UserCard PDA",
        seeds: '["user_card", vault, user]',
        address: cardPda(walletKey).toBase58(),
      });
    }
    return list;
  }, [walletKey]);

  const copyAddress = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(addr);
      setTimeout(() => setCopied((prev) => (prev === addr ? "" : prev)), 1500);
    } catch {
      // clipboard может быть недоступен в некоторых браузерах без https
    }
  };

  return (
    <div className="learn-stack">
      <section className="card">
        <h2>Как работает Simple Vault (4 шага)</h2>
        <div className="steps-grid">
          <div className="step-box">
            <div className="step-num">1 · Карточка</div>
            <h3>UserCard PDA</h3>
            <p className="muted small">
              Пользователь один раз создаёт личную карточку. Она хранит его внесённый баланс и количество{" "}
              <code>shares</code>.
            </p>
          </div>
          <div className="step-box">
            <div className="step-num">2 · Депозит</div>
            <h3>Mint Shares</h3>
            <p className="muted small">
              <code>{TOKEN_SYMBOL}</code> уходят в сейф (за вычетом <code>fee_bps</code> на <code>fee_wallet</code>), а
              пользователь получает квитанции <code>shares</code>.
            </p>
          </div>
          <div className="step-box">
            <div className="step-num">3 · Рынок</div>
            <h3>Raydium CLMM</h3>
            <p className="muted small">
              Админ меняет до 50% <code>{TOKEN_SYMBOL}</code> на <code>TOKEN_B</code> и открывает позицию. Пока включён{" "}
              <code>in_market</code>, входы и выходы закрыты.
            </p>
          </div>
          <div className="step-box">
            <div className="step-num">4 · Прибыль</div>
            <h3>Sync & Withdraw</h3>
            <p className="muted small">
              Позиция закрывается, <code>sync_vault</code> фиксирует новый TVL. Цена 1 <code>share</code> растёт или
              падает — держатели забирают итог.
            </p>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header-row">
          <div>
            <h2 style={{ marginBottom: 2 }}>Интерактивный симулятор цены Shares</h2>
            <p className="muted small">
              Покрути параметры, чтобы увидеть вживую, как комиссия и прибыль стратегии меняют курс 1 share и выплаты.
            </p>
          </div>
          <div className="btn-group">
            <button
              type="button"
              className="ghost small-btn"
              onClick={() => {
                setAliceDeposit(100);
                setBobDeposit(200);
                setFeePct(1);
                setYieldPct(25);
              }}
            >
              Прибыль +25%
            </button>
            <button
              type="button"
              className="ghost small-btn"
              onClick={() => {
                setAliceDeposit(100);
                setBobDeposit(200);
                setFeePct(1);
                setYieldPct(-15);
              }}
            >
              Просадка -15%
            </button>
            <button
              type="button"
              className="ghost small-btn"
              onClick={() => {
                setAliceDeposit(100);
                setBobDeposit(100);
                setFeePct(0);
                setYieldPct(50);
              }}
            >
              50/50 без комиссии
            </button>
          </div>
        </div>

        <div className="sim-sliders">
          <div className="slider-field">
            <label>
              Депозит Алисы: <strong>{aliceDeposit} {TOKEN_SYMBOL}</strong>
            </label>
            <input
              type="range"
              min={10}
              max={1000}
              step={10}
              value={aliceDeposit}
              onChange={(e) => setAliceDeposit(Number(e.target.value))}
            />
          </div>
          <div className="slider-field">
            <label>
              Депозит Боба: <strong>{bobDeposit} {TOKEN_SYMBOL}</strong>
            </label>
            <input
              type="range"
              min={0}
              max={1000}
              step={10}
              value={bobDeposit}
              onChange={(e) => setBobDeposit(Number(e.target.value))}
            />
          </div>
          <div className="slider-field">
            <label>
              Комиссия протокола: <strong>{feePct.toFixed(1)}%</strong>
            </label>
            <input
              type="range"
              min={0}
              max={5}
              step={0.5}
              value={feePct}
              onChange={(e) => setFeePct(Number(e.target.value))}
            />
          </div>
          <div className="slider-field">
            <label>
              Результат на Raydium: <strong className={yieldPct >= 0 ? "ok-text" : "bad"}>{yieldPct >= 0 ? `+${yieldPct}%` : `${yieldPct}%`}</strong>
            </label>
            <input
              type="range"
              min={-30}
              max={100}
              step={5}
              value={yieldPct}
              onChange={(e) => setYieldPct(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="sim-split" aria-label="Доли в пуле">
          <div className="sim-split-bar">
            <div className="sim-alice" style={{ width: `${sim.aliceSharePct}%` }} />
            <div className="sim-bob" style={{ width: `${sim.bobSharePct}%` }} />
          </div>
          <div className="clmm-labels">
            <span>Алиса: {sim.aliceSharePct.toFixed(1)}% ({sim.aliceShares.toFixed(2)} shares)</span>
            <span>Боб: {sim.bobSharePct.toFixed(1)}% ({sim.bobShares.toFixed(2)} shares)</span>
          </div>
        </div>

        <dl className="stats" style={{ marginTop: 14, marginBottom: 0 }}>
          <div>
            <dt>TVL после депозитов</dt>
            <dd>{sim.tvlBeforeYield.toFixed(2)} {TOKEN_SYMBOL}</dd>
          </div>
          <div>
            <dt>Комиссия на fee_wallet</dt>
            <dd>{sim.feeCollected.toFixed(2)} {TOKEN_SYMBOL}</dd>
          </div>
          <div>
            <dt>Итоговый TVL (после sync)</dt>
            <dd>{sim.tvlAfterYield.toFixed(2)} {TOKEN_SYMBOL}</dd>
          </div>
          <div>
            <dt>Цена 1 share</dt>
            <dd className={sim.sharePriceAfter >= sim.sharePriceBefore ? "ok-text" : "bad"}>
              {sim.sharePriceBefore.toFixed(4)} → {sim.sharePriceAfter.toFixed(4)}
            </dd>
          </div>
          <div>
            <dt>Вывод Алисы (итог / PnL)</dt>
            <dd>
              {sim.aliceOut.toFixed(2)}{" "}
              <span className={sim.aliceNetPnl >= 0 ? "ok-text small" : "bad small"}>
                ({sim.aliceNetPnl >= 0 ? "+" : ""}{sim.aliceNetPnl.toFixed(2)})
              </span>
            </dd>
          </div>
          <div>
            <dt>Вывод Боба (итог / PnL)</dt>
            <dd>
              {sim.bobOut.toFixed(2)}{" "}
              <span className={sim.bobNetPnl >= 0 ? "ok-text small" : "bad small"}>
                ({sim.bobNetPnl >= 0 ? "+" : ""}{sim.bobNetPnl.toFixed(2)})
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="card">
        <h2>Живые адреса и PDA (Devnet)</h2>
        <div className="feed-wrap">
          <table className="feed-table">
            <thead>
              <tr>
                <th>Аккаунт</th>
                <th>Seeds</th>
                <th>Адрес</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {pdas.map((p) => (
                <tr key={p.name}>
                  <td><strong>{p.name}</strong></td>
                  <td className="mono small muted">{p.seeds}</td>
                  <td className="mono small">{short(p.address)}</td>
                  <td className="btn-group">
                    <button type="button" className="ghost small-btn" onClick={() => copyAddress(p.address)}>
                      {copied === p.address ? "Скопировано!" : "Копировать"}
                    </button>
                    <a href={EXPLORER("address", p.address)} target="_blank" rel="noreferrer" className="small">
                      Explorer ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

