import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { TOKEN_SYMBOL } from "../config";
import {
  askCopilot,
  loadAiSettings,
  saveAiSettings,
  type AiProvider,
  type AiSettings,
  type CopilotCommand,
  type CopilotContext,
  type CopilotMessage,
} from "../lib/copilot";
import type { SimulationInput } from "../lib/math";

interface Props {
  ctx: CopilotContext;
  busy: boolean;
  onNavigate: (tab: "dashboard" | "analytics" | "learn", spotlight?: "vault" | "chart" | "account" | "admin") => void;
  onSetSimulator: (params: Partial<SimulationInput>) => void;
  onAction: (cmd: CopilotCommand) => Promise<void>;
}

const INITIAL_MSG: CopilotMessage = {
  id: "welcome",
  role: "assistant",
  source: "local",
  text: `Привет! Я **AI Vault Copilot**. Я вижу состояние контракта на devnet в реальном времени.\nМожешь спрашивать о механике (shares, PnL, PDA, Raydium CLMM) или давать команды — например: *«внеси 50 токенов»*, *«покажи симулятор +50%»* или *«что мне сейчас выгодно сделать?»*.`,
};

export function VaultCopilot({ ctx, busy, onNavigate, onSetSimulator, onAction }: Props) {
  const [open, setOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings());
  const [messages, setMessages] = useState<CopilotMessage[]>([INITIAL_MSG]);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open, thinking]);

  const applyCommands = (cmds: CopilotCommand[]) => {
    for (const c of cmds) {
      if (c.type === "navigate") onNavigate(c.tab, c.spotlight);
      if (c.type === "set_simulator") onSetSimulator(c.params);
    }
  };

  const sendPrompt = async (textOverride?: string) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || thinking) return;
    if (!textOverride) setInput("");

    const userMsg: CopilotMessage = { id: `u-${Date.now()}`, role: "user", text: prompt };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setThinking(true);

    try {
      const reply = await askCopilot(nextHistory, prompt, ctx, settings);
      applyCommands(reply.commands);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: reply.text,
          commands: reply.commands,
          source: reply.source,
        },
      ]);
    } catch (e: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          source: "local",
          text: `Ошибка API: ${e?.message || String(e)}. Проверьте ключ в ⚙️ или переключитесь на локальный режим (очистив ключ).`,
        },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const updateSettings = (patch: Partial<AiSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveAiSettings(next);
  };

  const modeLabel = settings.apiKey.trim()
    ? settings.provider === "gemini"
      ? "Gemini API"
      : "OpenAI API"
    : "Локальный режим";

  const quickPrompts = [
    "Что мне сейчас выгодно сделать?",
    "Объясни мой PnL и цену share",
    `Внеси 50 ${TOKEN_SYMBOL}`,
    "Покажи симулятор +50%",
    ...(ctx.isAdmin ? ["Где начислить доходность?"] : []),
  ];

  const renderActionLabel = (cmd: CopilotCommand): string | null => {
    switch (cmd.type) {
      case "propose_create_card":
        return "Создать UserCard";
      case "propose_deposit":
        return `Внести ${cmd.amount} ${TOKEN_SYMBOL}`;
      case "propose_withdraw":
        return `Вывести ${cmd.shares} shares`;
      case "propose_withdraw_all":
        return "Вывести всё (withdraw_all)";
      case "propose_close_card":
        return "Закрыть карточку (вернуть SOL)";
      case "propose_yield":
        return `Начислить +${cmd.amount} доходности`;
      default:
        return null;
    }
  };

  return (
    <>
      <motion.button
        type="button"
        className="copilot-fab"
        onClick={() => setOpen((v) => !v)}
        whileHover={{ scale: 1.04 }}
        whileTap={{ scale: 0.96 }}
        aria-label="Открыть AI-куратора"
      >
        <span className="copilot-spark">✦</span>
        <span>AI Куратор</span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.aside
            className="copilot-drawer"
            initial={{ opacity: 0, x: 40, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            aria-label="AI Vault Copilot"
          >
            <div className="copilot-head">
              <div>
                <strong>AI Vault Copilot</strong>
                <div className="muted small">{modeLabel}</div>
              </div>
              <div className="btn-group">
                <button
                  type="button"
                  className="ghost small-btn"
                  onClick={() => setShowSettings((v) => !v)}
                  title="Настройки API"
                >
                  ⚙️ API
                </button>
                <button
                  type="button"
                  className="ghost small-btn"
                  onClick={() => setMessages([INITIAL_MSG])}
                >
                  Очистить
                </button>
                <button
                  type="button"
                  className="ghost small-btn"
                  onClick={() => setOpen(false)}
                  aria-label="Свернуть"
                >
                  ×
                </button>
              </div>
            </div>

            {showSettings && (
              <div className="copilot-settings">
                <div className="field">
                  <label htmlFor="ai-provider">Провайдер API</label>
                  <select
                    id="ai-provider"
                    value={settings.provider}
                    onChange={(e) => updateSettings({ provider: e.target.value as AiProvider })}
                  >
                    <option value="gemini">Google Gemini (gemini-2.5-flash)</option>
                    <option value="openai">OpenAI / Compatible (gpt-4o-mini)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="ai-key">API-ключ (хранится только в браузере)</label>
                  <input
                    id="ai-key"
                    type="password"
                    placeholder={settings.provider === "gemini" ? "AIza..." : "sk-..."}
                    value={settings.apiKey}
                    onChange={(e) => updateSettings({ apiKey: e.target.value })}
                  />
                </div>
                {settings.provider === "openai" && (
                  <div className="field">
                    <label htmlFor="ai-base">Base URL (опционально)</label>
                    <input
                      id="ai-base"
                      placeholder="https://api.openai.com/v1"
                      value={settings.openaiBaseUrl ?? ""}
                      onChange={(e) => updateSettings({ openaiBaseUrl: e.target.value })}
                    />
                  </div>
                )}
                <p className="muted small" style={{ marginTop: 6 }}>
                  Без ключа бот работает в локальном режиме и всё равно распознаёт команды проекта. Ключ также можно
                  задать в <code>app/.env.local</code> через <code>VITE_GEMINI_API_KEY</code>.
                </p>
              </div>
            )}

            <div className="copilot-messages" ref={listRef}>
              {messages.map((m) => {
                const actionCmds = (m.commands ?? []).filter((c) => renderActionLabel(c) !== null);
                return (
                  <div key={m.id} className={`copilot-msg ${m.role}`}>
                    <div className="copilot-bubble">{m.text}</div>
                    {actionCmds.length > 0 && (
                      <div className="copilot-actions">
                        {actionCmds.map((cmd, idx) => {
                          const label = renderActionLabel(cmd)!;
                          return (
                            <button
                              key={`${m.id}-${idx}`}
                              type="button"
                              className="small-btn"
                              disabled={busy}
                              onClick={() => onAction(cmd)}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {thinking && <div className="muted small">Думаю и проверяю devnet…</div>}
            </div>

            <div className="copilot-chips">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="chip-btn"
                  disabled={thinking}
                  onClick={() => sendPrompt(p)}
                >
                  {p}
                </button>
              ))}
            </div>

            <form
              className="copilot-form"
              onSubmit={(e) => {
                e.preventDefault();
                sendPrompt();
              }}
            >
              <input
                placeholder="Спроси или напиши: «внеси 50»…"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={thinking}
              />
              <button type="submit" disabled={thinking || !input.trim()}>
                →
              </button>
            </form>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}

