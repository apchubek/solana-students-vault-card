import { useCallback, useEffect, useRef, useState } from "react";
import { ActionForm } from "./components/ActionForm";
import { EXPLORER, TOKEN_MINT, TOKEN_SYMBOL } from "./config";
import { formatAmount, parseAmount } from "./lib/amount";
import { describeError } from "./lib/errors";
import { previewShares, previewWithdraw } from "./lib/math";
import {
  closeCard,
  createCard,
  deposit,
  loadUser,
  loadVault,
  setDepositConfig,
  setPaused,
  vaultPda,
  withdraw,
  withdrawAll,
  type UserView,
  type VaultView,
} from "./lib/vault";
import {
  connectInjected,
  devWallet,
  hasInjectedWallet,
  onInjectedEvent,
  type BrowserWallet,
} from "./lib/wallet";

const SHARE_DECIMALS = 6; // share_mint в контракте: mint::decimals = 6
const MIN_SOL = 0.005; // примерно на создание карточки и пары аккаунтов

type Status = { kind: "ok" | "error"; text: string; sig?: string } | null;

const short = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;

export default function App() {
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [vault, setVault] = useState<VaultView | null | undefined>(undefined); // undefined = грузим
  const [user, setUser] = useState<UserView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  // Поля формы администратора
  const [feeBpsInput, setFeeBpsInput] = useState("");
  const [minDepositInput, setMinDepositInput] = useState("");

  // Текущий кошелёк для асинхронного кода: замыкание могло запомнить уже старый
  const walletRef = useRef<BrowserWallet | null>(null);
  walletRef.current = wallet;
  const requestId = useRef(0);
  // Пользователь сам нажал «Подключить» или «Отключить» — тихое автоподключение больше не вмешивается
  const userChoseWallet = useRef(false);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    const w = walletRef.current;
    const stale = () => id !== requestId.current || walletRef.current !== w;
    try {
      const [v, u] = await Promise.all([loadVault(), w ? loadUser(w.publicKey) : null]);
      if (stale()) return;
      setVault(v);
      setUser(u);
      setLoadError("");
    } catch (e) {
      if (stale()) return;
      setLoadError(describeError(e));
    }
  }, []);

  useEffect(() => {
    setUser(null);
    setLoadError("");
    refresh();
    const timer = setInterval(refresh, 20_000);
    return () => clearInterval(timer);
  }, [wallet, refresh]);

  // Синхронизируем значения админ-формы при первой загрузке vault
  useEffect(() => {
    if (!vault) return;
    setFeeBpsInput((prev) => (prev === "" ? String(vault.feeBps) : prev));
    setMinDepositInput((prev) => (prev === "" ? formatAmount(vault.minDeposit, vault.decimals) : prev));
  }, [vault]);

  // Phantom: тихое подключение, смена аккаунта, отключение
  useEffect(() => {
    if (!hasInjectedWallet()) return;
    const usingPhantom = () => walletRef.current?.kind === "injected";
    connectInjected(true)
      .then((w) => {
        if (!userChoseWallet.current) setWallet(w);
      })
      .catch(() => {});
    const offAccount = onInjectedEvent("accountChanged", () => {
      if (!usingPhantom()) return;
      connectInjected(true)
        .then((w) => usingPhantom() && setWallet(w))
        .catch(() => usingPhantom() && setWallet(null));
    });
    const offDisconnect = onInjectedEvent("disconnect", () => usingPhantom() && setWallet(null));
    return () => {
      offAccount();
      offDisconnect();
    };
  }, []);

  async function connect(kind: "injected" | "dev") {
    userChoseWallet.current = true;
    setStatus(null);
    try {
      setWallet(import.meta.env.DEV && kind === "dev" ? devWallet() : await connectInjected());
    } catch (e) {
      setStatus({ kind: "error", text: describeError(e) });
    }
  }

  async function disconnect() {
    userChoseWallet.current = true;
    await wallet?.disconnect().catch(() => {});
    setWallet(null);
    setStatus(null);
  }

  /** Отправить транзакцию, показать результат и обновить данные. */
  async function run(okText: string, send: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setStatus(null);
    try {
      const sig = await send();
      setStatus({ kind: "ok", text: okText, sig });
      await refresh();
      return true;
    } catch (e) {
      setStatus({ kind: "error", text: describeError(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const tokenFmt = (n: bigint) => `${formatAmount(n, vault?.decimals ?? 6)} ${TOKEN_SYMBOL}`;
  const shareFmt = (n: bigint) => `${formatAmount(n, SHARE_DECIMALS)} shares`;

  const sharePrice =
    vault && vault.totalShares > 0n
      ? `${(Number(vault.totalTokens) / Number(vault.totalShares)).toFixed(4)} ${TOKEN_SYMBOL}`
      : `1.0000 ${TOKEN_SYMBOL}`;

  const blockedReason = vault?.inMarket
    ? "Vault в рынке: внесение и вывод закрыты до sync_vault"
    : vault?.isPaused
      ? "Vault на паузе: операции временно остановлены админом"
      : undefined;

  const isAdmin = Boolean(wallet && vault && wallet.publicKey.equals(vault.admin));

  return (
    <div className="page">
      <header>
        <div>
          <h1>Simple Vault</h1>
          <p className="muted">Solana devnet · Anchor 0.31.1 · Raydium CLMM</p>
        </div>
        <div className="wallet">
          {!wallet ? (
            <>
              <button onClick={() => connect("injected")}>Подключить Phantom</button>
              {import.meta.env.DEV && (
                <button className="ghost" onClick={() => connect("dev")}>
                  Тестовый кошелёк
                </button>
              )}
            </>
          ) : (
            <>
              <button className="ghost" onClick={refresh} disabled={busy}>
                Обновить
              </button>
              <button className="ghost" onClick={disconnect} disabled={busy}>
                {wallet.name} ({short(wallet.publicKey.toBase58())}) · Выйти
              </button>
            </>
          )}
        </div>
      </header>

      {loadError && <div className="status error">{loadError}</div>}

      {status && (
        <div className={`status ${status.kind}`}>
          {status.text}{" "}
          {status.sig && (
            <a href={EXPLORER("tx", status.sig)} target="_blank" rel="noreferrer">
              Explorer ↗
            </a>
          )}
        </div>
      )}

      <section className="card">
        <h2>
          Состояние Vault
          {vault?.inMarket && <span className="badge">В рынке</span>}
          {vault?.isPaused && <span className="badge paused">На паузе</span>}
        </h2>
        {vault === undefined && !loadError && <p className="muted">Загружаем состояние из devnet…</p>}
        {vault === null && (
          <p className="note">
            Vault для <code>{TOKEN_MINT.toBase58()}</code> не найден в devnet. Админ может создать его командой{" "}
            <code>yarn setup-demo</code> и обновить <code>app/src/vault-config.json</code>.
          </p>
        )}
        {vault && (
          <>
            <dl className="stats">
              <div>
                <dt>Всего в vault (TVL)</dt>
                <dd>{tokenFmt(vault.totalTokens)}</dd>
              </div>
              <div>
                <dt>Выпущено shares</dt>
                <dd>{shareFmt(vault.totalShares)}</dd>
              </div>
              <div>
                <dt>Цена 1 share</dt>
                <dd>{sharePrice}</dd>
              </div>
              <div>
                <dt>Комиссия / Мин. депозит</dt>
                <dd>
                  {(vault.feeBps / 100).toFixed(2)}% / {tokenFmt(vault.minDeposit)}
                </dd>
              </div>
              <div>
                <dt>Собрано комиссий (A / B)</dt>
                <dd>
                  {formatAmount(vault.feesCollectedA, vault.decimals)} /{" "}
                  {formatAmount(vault.feesCollectedB, vault.decimals)}
                </dd>
              </div>
              <div>
                <dt>Режим</dt>
                <dd className={vault.inMarket || vault.isPaused ? "warn" : "ok-text"}>
                  {vault.inMarket
                    ? vault.positionOpen
                      ? "В рынке (позиция CLMM)"
                      : "В рынке (TOKEN_B)"
                    : vault.isPaused
                      ? "На паузе"
                      : "Обычный"}
                </dd>
              </div>
            </dl>
            <p className="muted small">
              Токен:{" "}
              <a href={EXPLORER("address", TOKEN_MINT.toBase58())} target="_blank" rel="noreferrer">
                {short(TOKEN_MINT.toBase58())}
              </a>{" "}
              · Vault PDA:{" "}
              <a href={EXPLORER("address", vaultPda.toBase58())} target="_blank" rel="noreferrer">
                {short(vaultPda.toBase58())}
              </a>{" "}
              · Пара Raydium: {vault.pairSet ? "настроена" : "не задана"}
            </p>
          </>
        )}
      </section>

      {vault && (
        <section className="card">
          <h2>Мой счёт</h2>
          {!wallet && <p className="muted">Подключите кошелёк, чтобы управлять карточкой, вносить и выводить токены.</p>}
          {wallet && !user && <p className="muted">Загружаем…</p>}
          {wallet && user && (
            <>
              <dl className="stats">
                <div>
                  <dt>SOL</dt>
                  <dd>{user.sol.toFixed(4)}</dd>
                </div>
                <div>
                  <dt>{TOKEN_SYMBOL} на кошельке</dt>
                  <dd>{tokenFmt(user.tokens)}</dd>
                </div>
                <div>
                  <dt>Мои shares</dt>
                  <dd>{shareFmt(user.shares)}</dd>
                </div>
                <div>
                  <dt>{vault.inMarket ? "Стоили до выхода в рынок" : "Они стоят сейчас"}</dt>
                  <dd>{tokenFmt(previewWithdraw(user.shares, vault.totalTokens, vault.totalShares))}</dd>
                </div>
              </dl>

              {(user.sol < MIN_SOL || user.tokens === 0n) && (
                <p className="note">
                  Нужны тестовые SOL и {TOKEN_SYMBOL}. Выполните в корне проекта:
                  <br />
                  <code>yarn faucet {wallet.publicKey.toBase58()}</code>
                </p>
              )}

              {!user.card ? (
                <div className="action">
                  <h3>Шаг 1. Карточка пользователя</h3>
                  <p className="hint">
                    Карточка — ваш личный PDA-аккаунт в vault. Без неё контракт не примет депозит. Создаётся один раз,
                    стоит ~0.001 SOL ренты.
                  </p>
                  <button
                    disabled={busy || user.sol < MIN_SOL}
                    onClick={() => run("Карточка создана.", () => createCard(wallet))}
                  >
                    {busy ? "Ждём подтверждения…" : "Создать карточку"}
                  </button>
                </div>
              ) : (
                <>
                  <div className="card-header-row">
                    <p className="muted small">
                      Карточка: внесено {tokenFmt(user.card.deposited)}, shares по карточке{" "}
                      {shareFmt(user.card.shares)}
                    </p>
                    <button
                      className="danger"
                      disabled={busy || user.card.shares > 0n}
                      title={
                        user.card.shares > 0n
                          ? "Сначала выведите все shares"
                          : "Закрыть UserCard и вернуть ~0.001 SOL ренты"
                      }
                      onClick={() => run("Карточка закрыта, рента SOL возвращена.", () => closeCard(wallet))}
                    >
                      Закрыть карточку (вернуть SOL)
                    </button>
                  </div>

                  {/* key: при смене кошелька формы создаются заново */}
                  <div className="actions" key={wallet.publicKey.toBase58()}>
                    <ActionForm
                      title="Внести"
                      unit={TOKEN_SYMBOL}
                      decimals={vault.decimals}
                      max={user.tokens}
                      min={vault.minDeposit > 0n ? vault.minDeposit : undefined}
                      busy={busy}
                      blockedReason={blockedReason}
                      submitLabel="Внести"
                      previewOut={(a) => previewShares(a, vault.totalTokens, vault.totalShares, vault.feeBps)}
                      formatOut={shareFmt}
                      onSubmit={(a) => run(`Внесено ${tokenFmt(a)}.`, () => deposit(wallet, a, vault.feeWallet))}
                    />
                    <ActionForm
                      title="Вывести"
                      unit="shares"
                      decimals={SHARE_DECIMALS}
                      max={user.shares}
                      busy={busy}
                      blockedReason={blockedReason}
                      submitLabel="Вывести"
                      previewOut={(s) => previewWithdraw(s, vault.totalTokens, vault.totalShares)}
                      formatOut={tokenFmt}
                      onSubmit={(s) => run(`Выведено ${shareFmt(s)}.`, () => withdraw(wallet, s))}
                      extraLabel="Вывести всё (withdraw_all)"
                      onExtra={() => run("Все shares выведены.", () => withdrawAll(wallet))}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {vault && isAdmin && wallet && (
        <section className="card">
          <h2>Панель администратора</h2>
          <div className="admin-grid">
            <div className="field">
              <label htmlFor="fee-bps">Комиссия (bps, 100 = 1%)</label>
              <input
                id="fee-bps"
                inputMode="numeric"
                value={feeBpsInput}
                onChange={(e) => setFeeBpsInput(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="field">
              <label htmlFor="min-dep">Мин. депозит ({TOKEN_SYMBOL})</label>
              <input
                id="min-dep"
                inputMode="decimal"
                value={minDepositInput}
                onChange={(e) => setMinDepositInput(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>
          <div className="btn-group">
            <button
              disabled={busy}
              onClick={() => {
                const bps = Number(feeBpsInput);
                if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
                  setStatus({ kind: "error", text: "Комиссия должна быть целым числом от 0 до 10000 bps." });
                  return;
                }
                let minDep: bigint;
                try {
                  minDep = minDepositInput.trim() ? parseAmount(minDepositInput, vault.decimals) : 0n;
                } catch (e: any) {
                  setStatus({ kind: "error", text: e.message });
                  return;
                }
                run("Настройки депозита обновлены.", () =>
                  setDepositConfig(wallet, bps, minDep, vault.isPaused)
                );
              }}
            >
              Сохранить настройки
            </button>
            <button
              className="ghost"
              disabled={busy}
              onClick={() =>
                run(vault.isPaused ? "Vault снят с паузы." : "Vault поставлен на паузу.", () =>
                  setPaused(wallet, !vault.isPaused)
                )
              }
            >
              {vault.isPaused ? "Снять с паузы" : "Поставить на паузу"}
            </button>
          </div>
        </section>
      )}

      <footer className="muted small">
        Операции Raydium CLMM (swap, лимит 50%, open_position, increase_liquidity, collect_fees, close_position,
        sync_vault) покрыты контрактом и тестами (недели 12–13).
      </footer>
    </div>
  );
}

