import { useCallback, useEffect, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { AnimatePresence, motion } from "framer-motion";
import { ActionForm } from "./components/ActionForm";
import { ActivityFeed } from "./components/ActivityFeed";
import { AnimatedNumber } from "./components/AnimatedNumber";
import { ClmmRangeCard } from "./components/ClmmRangeCard";
import { LearnSimulator } from "./components/LearnSimulator";
import { OnboardingChecklist } from "./components/OnboardingChecklist";
import { ToastBanner, type ToastStatus } from "./components/ToastBanner";
import { VaultChart } from "./components/VaultChart";
import { VaultCopilot } from "./components/VaultCopilot";
import { VaultSkeleton } from "./components/VaultSkeleton";
import { YieldCalculator } from "./components/YieldCalculator";
import { EXPLORER, TOKEN_MINT, TOKEN_SYMBOL } from "./config";
import { formatAmount, parseAmount } from "./lib/amount";
import type { CopilotCommand } from "./lib/copilot";
import { describeError } from "./lib/errors";
import { checkFaucetAvailable, requestDevFaucet } from "./lib/faucet";
import { loadVaultHistory, type VaultHistoryItem } from "./lib/history";
import { calcUserPosition, previewShares, previewWithdraw, type SimulationInput } from "./lib/math";
import {
  closeCard,
  createCard,
  deposit,
  distributeYield,
  loadUser,
  loadVault,
  setDepositConfig,
  setLockup,
  setPaused,
  setPerformanceFee,
  setStrategist,
  transferAdmin,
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
  type DevWalletProfile,
} from "./lib/wallet";

const SHARE_DECIMALS = 6; // share_mint в контракте: mint::decimals = 6
const MIN_SOL = 0.005; // примерно на создание карточки и пары аккаунтов

type Tab = "dashboard" | "analytics" | "learn";
type SpotlightSection = "vault" | "chart" | "account" | "admin" | null;
type Theme = "light" | "dark";

const THEME_STORAGE_KEY = "vault-theme";

function readInitialTheme(): Theme {
  if (typeof window === "undefined") return "light";
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const short = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;

export default function App() {
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [spotlight, setSpotlight] = useState<SpotlightSection>(null);
  const spotlightTimerRef = useRef<number | null>(null);
  const [externalSim, setExternalSim] = useState<(Partial<SimulationInput> & { nonce: number }) | undefined>(
    undefined
  );
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [vault, setVault] = useState<VaultView | null | undefined>(undefined); // undefined = грузим
  const [user, setUser] = useState<UserView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [history, setHistory] = useState<VaultHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [busy, setBusy] = useState(false);
  const [faucetAvailable, setFaucetAvailable] = useState(false);
  const [devMenuOpen, setDevMenuOpen] = useState(false);
  const [status, setStatus] = useState<ToastStatus | null>(null);
  const toastIdRef = useRef(0);

  const pushToast = useCallback((kind: "ok" | "error", text: string, sig?: string) => {
    setStatus({ id: ++toastIdRef.current, kind, text, sig });
  }, []);

  // Поля формы администратора / стратега
  const [feeBpsInput, setFeeBpsInput] = useState("");
  const [minDepositInput, setMinDepositInput] = useState("");
  const [lockupInput, setLockupInput] = useState("");
  const [perfFeeInput, setPerfFeeInput] = useState("");
  const [strategistInput, setStrategistInput] = useState("");
  const [newAdminInput, setNewAdminInput] = useState("");
  const [yieldInput, setYieldInput] = useState("25");
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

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
      if (v) {
        setHistoryLoading(true);
        loadVaultHistory(v.decimals)
          .then((items) => {
            if (stale()) return;
            setHistory(items);
            setHistoryError("");
          })
          .catch((err) => {
            if (stale()) return;
            setHistoryError(describeError(err));
          })
          .finally(() => {
            if (!stale()) setHistoryLoading(false);
          });
      }
    } catch (e) {
      if (stale()) return;
      setLoadError(describeError(e));
    }
  }, []);

  useEffect(() => {
    setUser(null);
    setLoadError("");
    refresh();
    const timer = setInterval(refresh, 45_000);
    return () => clearInterval(timer);
  }, [wallet, refresh]);

  useEffect(() => {
    checkFaucetAvailable().then(setFaucetAvailable);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (spotlightTimerRef.current !== null) window.clearTimeout(spotlightTimerRef.current);
    };
  }, []);

  // Автоматически скрываем успешные toast-уведомления через 7 секунд
  useEffect(() => {
    if (!status || status.kind !== "ok") return;
    const t = setTimeout(() => setStatus(null), 7000);
    return () => clearTimeout(t);
  }, [status]);

  // Синхронизируем значения админ-формы при первой загрузке vault
  useEffect(() => {
    if (!vault) return;
    setFeeBpsInput((prev) => (prev === "" ? String(vault.feeBps) : prev));
    setMinDepositInput((prev) => (prev === "" ? formatAmount(vault.minDeposit, vault.decimals) : prev));
    setLockupInput((prev) => (prev === "" ? String(vault.withdrawLockupSecs) : prev));
    setPerfFeeInput((prev) => (prev === "" ? String(vault.performanceFeeBps) : prev));
    setStrategistInput((prev) => (prev === "" ? vault.strategist.toBase58() : prev));
  }, [vault]);

  // Живой секундный таймер для обратного отсчёта Cooldown / Lockup на выводе
  const hasActiveLockup = Boolean(
    vault &&
      vault.withdrawLockupSecs > 0 &&
      user?.card &&
      user.card.shares > 0n &&
      user.card.lastDepositTs > 0
  );
  useEffect(() => {
    if (!hasActiveLockup) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const timer = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveLockup]);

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

  async function connect(kind: "injected" | "dev", profile: DevWalletProfile = "alice") {
    userChoseWallet.current = true;
    setDevMenuOpen(false);
    setStatus(null);
    try {
      setWallet(import.meta.env.DEV && kind === "dev" ? devWallet(profile) : await connectInjected());
    } catch (e) {
      pushToast("error", describeError(e));
    }
  }

  async function requestTokens() {
    if (!wallet || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await requestDevFaucet(wallet.publicKey.toBase58(), 1000);
      pushToast(
        "ok",
        `Получено +${res.amount} ${res.tokenSymbol}${res.solSent ? " и +0.02 SOL" : ""}.`,
        res.signature
      );
      await refresh();
    } catch (e) {
      pushToast("error", describeError(e));
    } finally {
      setBusy(false);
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
      pushToast("ok", okText, sig);
      await refresh();
      return true;
    } catch (e) {
      pushToast("error", describeError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const tokenFmt = (n: bigint) => `${formatAmount(n, vault?.decimals ?? 6)} ${TOKEN_SYMBOL}`;
  const shareFmt = (n: bigint) => `${formatAmount(n, SHARE_DECIMALS)} shares`;

  const sharePriceNum =
    vault && vault.totalShares > 0n ? Number(vault.totalTokens) / Number(vault.totalShares) : 1;
  const tvlNum = vault ? Number(vault.totalTokens) / 10 ** vault.decimals : 0;
  const totalSharesNum = vault ? Number(vault.totalShares) / 10 ** SHARE_DECIMALS : 0;
  const hasYieldHistory = history.some((i) => i.action === "yield" || i.action === "collect_fees");

  const blockedReason = vault?.inMarket
    ? "Vault в рынке: внесение и вывод закрыты до sync_vault"
    : vault?.isPaused
      ? "Vault на паузе: операции временно остановлены админом"
      : undefined;

  const lockupRemaining =
    vault && vault.withdrawLockupSecs > 0 && user?.card && user.card.lastDepositTs > 0
      ? Math.max(0, user.card.lastDepositTs + vault.withdrawLockupSecs - nowSec)
      : 0;

  const withdrawBlockedReason =
    blockedReason ??
    (lockupRemaining > 0
      ? `Вывод на Cooldown (Lockup): осталось ${lockupRemaining} сек.`
      : undefined);

  const isAdmin = Boolean(wallet && vault && wallet.publicKey.equals(vault.admin));
  const isStrategist = Boolean(wallet && vault && wallet.publicKey.equals(vault.strategist));
  const tabs: { id: Tab; label: string }[] = [
    { id: "dashboard", label: "Дашборд (Vault)" },
    { id: "analytics", label: `CLMM и История (${history.length})` },
    { id: "learn", label: "Обучение и Симулятор" },
  ];

  return (
    <div className="page">
      <header className="hero-header">
        <div>
          <div className="brand-row">
            <h1>Simple Vault</h1>
            <span className="devnet-dot">Devnet Live</span>
          </div>
          <p className="muted">Solana devnet · Anchor 0.31.1 · Raydium CLMM</p>
        </div>
        <div className="wallet">
          <button
            type="button"
            className="ghost theme-toggle"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
            title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          >
            {theme === "dark" ? "☀ Светлая" : "☾ Тёмная"}
          </button>
          {!wallet ? (
            <>
              <button onClick={() => connect("injected")}>Подключить Phantom</button>
              {import.meta.env.DEV && (
                <div className="dev-dropdown">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setDevMenuOpen((v) => !v)}
                    aria-expanded={devMenuOpen}
                  >
                    Тестовый кошелёк ▾
                  </button>
                  {devMenuOpen && (
                    <div className="dev-menu" role="menu">
                      <button type="button" className="dev-menu-item" onClick={() => connect("dev", "alice")}>
                        Алиса (Dev)
                      </button>
                      <button type="button" className="dev-menu-item" onClick={() => connect("dev", "bob")}>
                        Боб (Dev)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              {import.meta.env.DEV && (
                <div className="dev-dropdown">
                  <button
                    type="button"
                    className="ghost"
                    disabled={busy}
                    onClick={() => setDevMenuOpen((v) => !v)}
                    aria-expanded={devMenuOpen}
                  >
                    Сменить (Алиса / Боб) ▾
                  </button>
                  {devMenuOpen && (
                    <div className="dev-menu" role="menu">
                      <button
                        type="button"
                        className={`dev-menu-item ${wallet.kind === "dev" && wallet.profile === "alice" ? "active" : ""}`}
                        onClick={() => connect("dev", "alice")}
                      >
                        Алиса (Dev)
                      </button>
                      <button
                        type="button"
                        className={`dev-menu-item ${wallet.kind === "dev" && wallet.profile === "bob" ? "active" : ""}`}
                        onClick={() => connect("dev", "bob")}
                      >
                        Боб (Dev)
                      </button>
                      <button
                        type="button"
                        className={`dev-menu-item ${wallet.kind === "injected" ? "active" : ""}`}
                        onClick={() => connect("injected")}
                      >
                        Phantom
                      </button>
                    </div>
                  )}
                </div>
              )}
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

      <nav className="nav-tabs" aria-label="Разделы приложения">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tab === t.id ? "nav-tab active" : "nav-tab"}
            onClick={() => {
              setTab(t.id);
              setSpotlight(null);
            }}
          >
            {tab === t.id && (
              <motion.span
                layoutId="active-nav-pill"
                className="nav-pill"
                transition={{ type: "spring", stiffness: 380, damping: 32 }}
              />
            )}
            <span className="nav-tab-label">{t.label}</span>
          </button>
        ))}
      </nav>

      {loadError && <div className="status error">{loadError}</div>}
      <ToastBanner status={status} onClose={() => setStatus(null)} />

      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          {tab === "learn" && <LearnSimulator walletKey={wallet?.publicKey} externalSim={externalSim} />}

          {tab !== "learn" && vault === undefined && !loadError && <VaultSkeleton />}

          {tab !== "learn" && vault !== undefined && (
            <section className={`card ${spotlight === "vault" ? "spotlight-ring" : ""}`}>
              <h2>
                Состояние Vault
                {vault?.inMarket && <span className="badge">В рынке</span>}
                {vault?.isPaused && <span className="badge paused">На паузе</span>}
              </h2>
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
                      <dd>
                        <AnimatedNumber value={tvlNum} decimals={2} suffix={` ${TOKEN_SYMBOL}`} />
                      </dd>
                    </div>
                    <div>
                      <dt>Выпущено shares</dt>
                      <dd>
                        <AnimatedNumber value={totalSharesNum} decimals={2} suffix=" shares" />
                      </dd>
                    </div>
                    <div>
                      <dt>Цена 1 share</dt>
                      <dd>
                        <AnimatedNumber value={sharePriceNum} decimals={4} suffix={` ${TOKEN_SYMBOL}`} />
                      </dd>
                    </div>
                    <div>
                      <dt>Комиссия / Мин. депозит</dt>
                      <dd>
                        {(vault.feeBps / 100).toFixed(2)}% / {tokenFmt(vault.minDeposit)}
                      </dd>
                    </div>
                    <div>
                      <dt>Perf. Fee / Lockup</dt>
                      <dd>
                        {(vault.performanceFeeBps / 100).toFixed(2)}% /{" "}
                        {vault.withdrawLockupSecs > 0 ? `${vault.withdrawLockupSecs}с` : "выкл"}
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
                    · Админ: <code>{short(vault.admin.toBase58())}</code> · Стратег:{" "}
                    <code>{short(vault.strategist.toBase58())}</code> · Пара Raydium:{" "}
                    {vault.pairSet ? "настроена" : "не задана"}
                  </p>
                </>
              )}
            </section>
          )}

          {tab === "dashboard" && vault && (
            <>
              <OnboardingChecklist
                connected={Boolean(wallet)}
                vault={vault}
                user={user}
                hasYieldHistory={hasYieldHistory}
              />
              <div className={spotlight === "chart" ? "spotlight-ring rounded-wrap" : ""}>
                <VaultChart
                  items={history}
                  loading={historyLoading}
                  currentPrice={sharePriceNum}
                  currentTvl={tvlNum}
                  theme={theme}
                />
              </div>
              <YieldCalculator feeBps={vault.feeBps} currentSharePrice={sharePriceNum} />
            </>
          )}

          {tab === "analytics" && vault && (
            <>
              <ClmmRangeCard vault={vault} />
              <ActivityFeed
                items={history}
                decimals={vault.decimals}
                loading={historyLoading}
                error={historyError}
                walletAddress={wallet?.publicKey.toBase58()}
              />
            </>
          )}

          {tab === "dashboard" && vault && (
            <section className={`card ${spotlight === "account" ? "spotlight-ring" : ""}`}>
              <div className="card-header-row" style={{ marginBottom: 12 }}>
                <h2 style={{ marginBottom: 0 }}>Мой счёт</h2>
                {wallet && faucetAvailable && (
                  <button
                    type="button"
                    className="ghost small-btn faucet-btn"
                    disabled={busy}
                    onClick={requestTokens}
                  >
                    {busy ? "Ждём devnet…" : `Получить 1000 ${TOKEN_SYMBOL}`}
                  </button>
                )}
              </div>
              {!wallet && <p className="muted">Подключите кошелёк, чтобы управлять карточкой, вносить и выводить токены.</p>}
              {wallet && !user && (
                <div className="stats" aria-busy="true">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i}>
                      <div className="skel skel-label" />
                      <div className="skel skel-val" />
                    </div>
                  ))}
                </div>
              )}
              {wallet && user && (() => {
                const posStats = calcUserPosition(
                  user.shares,
                  user.card?.deposited ?? 0n,
                  vault.totalTokens,
                  vault.totalShares
                );
                const pnlSign = posStats.pnl > 0n ? "+" : posStats.pnl < 0n ? "-" : "";
                const pnlAbs = posStats.pnl < 0n ? -posStats.pnl : posStats.pnl;
                const pnlClass = posStats.pnl > 0n ? "ok-text" : posStats.pnl < 0n ? "bad" : "";

                return (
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
                      <dt>{vault.inMarket ? "Стоили до выхода в рынок" : "Текущая стоимость"}</dt>
                      <dd>{tokenFmt(posStats.currentValue)}</dd>
                    </div>
                    <div>
                      <dt>Доходность (PnL)</dt>
                      <dd className={pnlClass}>
                        {pnlSign}
                        {tokenFmt(pnlAbs)} ({pnlSign}
                        {Math.abs(posStats.pnlPct).toFixed(2)}%)
                      </dd>
                    </div>
                    <div>
                      <dt>Доля в vault</dt>
                      <dd>
                        {posStats.poolSharePct.toFixed(2)}%
                        <div className="share-bar">
                          <div
                            className="share-bar-fill"
                            style={{ width: `${Math.min(100, posStats.poolSharePct)}%` }}
                          />
                        </div>
                      </dd>
                    </div>
                  </dl>

                  {(user.sol < MIN_SOL || user.tokens === 0n) && (
                    <div className="note faucet-note">
                      <div>
                        Нужны тестовые SOL и {TOKEN_SYMBOL}.
                        {!faucetAvailable && (
                          <>
                            {" "}Выполните в корне проекта:
                            <br />
                            <code>yarn faucet {wallet.publicKey.toBase58()}</code>
                          </>
                        )}
                      </div>
                      {faucetAvailable && (
                        <button type="button" className="small-btn" disabled={busy} onClick={requestTokens}>
                          {busy ? "Выдаём…" : `Получить 1000 ${TOKEN_SYMBOL} (+0.02 SOL)`}
                        </button>
                      )}
                    </div>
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
                          blockedReason={withdrawBlockedReason}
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
                );
              })()}
            </section>
          )}

          {tab === "dashboard" && vault && (isAdmin || isStrategist) && wallet && (
            <section className={`card ${spotlight === "admin" ? "spotlight-ring" : ""}`}>
              <div className="card-header-row">
                <h2 style={{ marginBottom: 0 }}>
                  {isAdmin ? "Панель администратора" : "Панель стратега"}
                  <span className="pill">
                    {isAdmin && isStrategist ? "Админ + Стратег" : isAdmin ? "Только Админ" : "Только Стратег"}
                  </span>
                </h2>
                {isAdmin && (
                  <div className="btn-group">
                    <button
                      type="button"
                      className="ghost small-btn"
                      disabled={busy}
                      onClick={() => {
                        setFeeBpsInput("100");
                        setMinDepositInput("10");
                        run("Включён режим: комиссия 1%, мин. 10.", () =>
                          setDepositConfig(wallet, 100, parseAmount("10", vault.decimals), vault.isPaused)
                        );
                      }}
                    >
                      Пресет: 1% + мин. 10
                    </button>
                    <button
                      type="button"
                      className="ghost small-btn"
                      disabled={busy}
                      onClick={() => {
                        setFeeBpsInput("0");
                        setMinDepositInput("0");
                        run("Включён режим: без комиссии (0%).", () =>
                          setDepositConfig(wallet, 0, 0n, vault.isPaused)
                        );
                      }}
                    >
                      Пресет: 0%
                    </button>
                  </div>
                )}
              </div>

              {isAdmin && (
                <>
                  <div className="admin-grid">
                    <div className="field">
                      <label htmlFor="fee-bps">Комиссия депозита (bps, 100 = 1%)</label>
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
                          pushToast("error", "Комиссия должна быть целым числом от 0 до 10000 bps.");
                          return;
                        }
                        let minDep: bigint;
                        try {
                          minDep = minDepositInput.trim() ? parseAmount(minDepositInput, vault.decimals) : 0n;
                        } catch (e: any) {
                          pushToast("error", e.message);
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

                  <hr className="divider" />
                  <h3>Защита от входа перед Yield (Lockup) и Performance Fee</h3>
                  <p className="muted small" style={{ marginBottom: 10 }}>
                    Cooldown запрещает вывод сразу после депозита (защита от перехвата чужой доходности), а Performance Fee
                    удерживает долю с начисляемой прибыли на <code>fee_wallet</code>.
                  </p>
                  <div className="admin-grid">
                    <div className="field">
                      <label htmlFor="lockup-secs">Cooldown / Lockup (секунды)</label>
                      <div className="row">
                        <input
                          id="lockup-secs"
                          inputMode="numeric"
                          value={lockupInput}
                          onChange={(e) => setLockupInput(e.target.value)}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const secs = Number(lockupInput);
                            if (!Number.isInteger(secs) || secs < 0 || secs > 30 * 86_400) {
                              pushToast("error", "Lockup должен быть целым числом от 0 до 2592000 сек.");
                              return;
                            }
                            run(`Установлен Cooldown: ${secs} сек.`, () => setLockup(wallet, secs));
                          }}
                        >
                          Задать
                        </button>
                      </div>
                      <div className="btn-group" style={{ marginTop: 6 }}>
                        {[0, 60, 300].map((s) => (
                          <button
                            key={s}
                            type="button"
                            className="chip-btn"
                            disabled={busy}
                            onClick={() => setLockupInput(String(s))}
                          >
                            {s === 0 ? "Выкл (0с)" : `${s} сек`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="field">
                      <label htmlFor="perf-fee">Performance Fee (bps, 1000 = 10%, макс 5000)</label>
                      <div className="row">
                        <input
                          id="perf-fee"
                          inputMode="numeric"
                          value={perfFeeInput}
                          onChange={(e) => setPerfFeeInput(e.target.value)}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const bps = Number(perfFeeInput);
                            if (!Number.isInteger(bps) || bps < 0 || bps > 5_000) {
                              pushToast("error", "Performance Fee должна быть от 0 до 5000 bps (50%).");
                              return;
                            }
                            run(`Performance Fee обновлена: ${(bps / 100).toFixed(2)}%.`, () =>
                              setPerformanceFee(wallet, bps)
                            );
                          }}
                        >
                          Задать
                        </button>
                      </div>
                      <div className="btn-group" style={{ marginTop: 6 }}>
                        {[0, 1000, 2000].map((bps) => (
                          <button
                            key={bps}
                            type="button"
                            className="chip-btn"
                            disabled={busy}
                            onClick={() => setPerfFeeInput(String(bps))}
                          >
                            {bps / 100}%
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              <hr className="divider" />
              <h3>Начислить доходность в vault (distribute_yield)</h3>
              <p className="muted small" style={{ marginBottom: 10 }}>
                Доступно админу и стратегу. Переводит {TOKEN_SYMBOL} в сейф без выпуска новых shares — цена 1 share сразу
                растёт.
                {vault.performanceFeeBps > 0 && (
                  <>
                    {" "}Активна Performance Fee <strong>{(vault.performanceFeeBps / 100).toFixed(2)}%</strong> (удержится на{" "}
                    <code>fee_wallet</code>).
                  </>
                )}
              </p>
              <div className="row" style={{ marginBottom: 8 }}>
                <input
                  inputMode="decimal"
                  placeholder={`Сумма ${TOKEN_SYMBOL}`}
                  value={yieldInput}
                  onChange={(e) => setYieldInput(e.target.value)}
                  disabled={busy || vault.inMarket || vault.totalShares === 0n}
                  aria-label="Сумма доходности"
                />
                {[10, 25, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="ghost"
                    disabled={busy}
                    onClick={() => setYieldInput(String(preset))}
                  >
                    +{preset}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={busy || vault.inMarket || vault.totalShares === 0n}
                  onClick={() => {
                    let amt: bigint;
                    try {
                      amt = parseAmount(yieldInput, vault.decimals);
                    } catch (e: any) {
                      pushToast("error", e.message);
                      return;
                    }
                    if (amt <= 0n) {
                      pushToast("error", "Сумма доходности должна быть больше нуля.");
                      return;
                    }
                    run(`Начислена доходность +${tokenFmt(amt)}.`, () =>
                      distributeYield(wallet, amt, vault.feeWallet)
                    );
                  }}
                >
                  Начислить
                </button>
              </div>
              {vault.totalShares === 0n && (
                <p className="muted small">Сначала пользователь должен сделать первый депозит (total_shares &gt; 0).</p>
              )}

              {isAdmin && (
                <>
                  <hr className="divider" />
                  <h3>Разделение ролей (Strategist) и смена администратора</h3>
                  <p className="muted small" style={{ marginBottom: 10 }}>
                    <strong>Strategist</strong> может крутить позиции Raydium и вызывать <code>distribute_yield</code>, но не
                    имеет прав менять <code>fee_wallet</code>, паузу, комиссии или админа.
                  </p>
                  <div className="admin-grid">
                    <div className="field">
                      <label htmlFor="strategist-addr">Назначить стратега (set_strategist)</label>
                      <div className="row">
                        <input
                          id="strategist-addr"
                          placeholder="Pubkey стратега"
                          value={strategistInput}
                          onChange={(e) => setStrategistInput(e.target.value)}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="ghost"
                          disabled={busy || !strategistInput.trim()}
                          onClick={() => {
                            let pk: PublicKey;
                            try {
                              pk = new PublicKey(strategistInput.trim());
                            } catch {
                              pushToast("error", "Некорректный Solana-адрес стратега.");
                              return;
                            }
                            run(`Стратег обновлён: ${short(pk.toBase58())}.`, () => setStrategist(wallet, pk));
                          }}
                        >
                          Назначить
                        </button>
                      </div>
                    </div>

                    <div className="field">
                      <label htmlFor="new-admin-addr">Передать права админа (transfer_admin)</label>
                      <div className="row">
                        <input
                          id="new-admin-addr"
                          placeholder="Pubkey нового админа"
                          value={newAdminInput}
                          onChange={(e) => setNewAdminInput(e.target.value)}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="danger"
                          disabled={busy || !newAdminInput.trim()}
                          onClick={() => {
                            let pk: PublicKey;
                            try {
                              pk = new PublicKey(newAdminInput.trim());
                            } catch {
                              pushToast("error", "Некорректный Solana-адрес нового админа.");
                              return;
                            }
                            if (!window.confirm(`Передать права администратора адресу ${pk.toBase58()}? Вы потеряете доступ к панели админа.`)) {
                              return;
                            }
                            run(`Права админа переданы: ${short(pk.toBase58())}.`, () =>
                              transferAdmin(wallet, pk)
                            ).then((ok) => {
                              if (ok) setNewAdminInput("");
                            });
                          }}
                        >
                          Передать
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </motion.div>
      </AnimatePresence>

      <footer className="muted small">
        Simple Vault · Solana Devnet · Anchor 0.31.1 · Raydium CLMM CPI · TradingView Lightweight Charts
      </footer>

      <VaultCopilot
        ctx={{
          vault,
          user,
          walletAddress: wallet?.publicKey.toBase58(),
          isAdmin,
          history,
        }}
        busy={busy}
        onNavigate={(targetTab, spot, persist) => {
          setTab(targetTab);
          if (spotlightTimerRef.current !== null) {
            window.clearTimeout(spotlightTimerRef.current);
            spotlightTimerRef.current = null;
          }
          setSpotlight(spot ?? null);
          if (spot && !persist) {
            spotlightTimerRef.current = window.setTimeout(() => {
              setSpotlight(null);
              spotlightTimerRef.current = null;
            }, 4500);
          }
        }}
        onSetSimulator={(params) => {
          setExternalSim({ ...params, nonce: Date.now() });
          setTab("learn");
        }}
        onAction={async (cmd: CopilotCommand) => {
          if (!wallet) {
            pushToast("error", "Сначала подключите Phantom или тестовый кошелёк в правом верхнем углу.");
            return;
          }
          if (!vault) {
            pushToast("error", "Vault ещё загружается или не найден.");
            return;
          }
          if (cmd.type === "propose_create_card") {
            await run("Карточка создана.", () => createCard(wallet));
          } else if (cmd.type === "propose_deposit") {
            const raw = parseAmount(String(cmd.amount), vault.decimals);
            await run(`Внесено ${tokenFmt(raw)}.`, () => deposit(wallet, raw, vault.feeWallet));
          } else if (cmd.type === "propose_withdraw") {
            const raw = parseAmount(String(cmd.shares), SHARE_DECIMALS);
            await run(`Выведено ${shareFmt(raw)}.`, () => withdraw(wallet, raw));
          } else if (cmd.type === "propose_withdraw_all") {
            await run("Все shares выведены.", () => withdrawAll(wallet));
          } else if (cmd.type === "propose_close_card") {
            await run("Карточка закрыта, рента SOL возвращена.", () => closeCard(wallet));
          } else if (cmd.type === "propose_yield") {
            const raw = parseAmount(String(cmd.amount), vault.decimals);
            await run(`Начислена доходность +${tokenFmt(raw)}.`, () =>
              distributeYield(wallet, raw, vault.feeWallet)
            );
          }
        }}
      />
    </div>
  );
}

