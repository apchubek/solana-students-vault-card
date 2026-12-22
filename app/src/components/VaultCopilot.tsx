import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { TOKEN_SYMBOL } from "../config";
import {
  askCopilotStream,
  buildTourSteps,
  checkCopilotStatus,
  streamLocalText,
  type CopilotCommand,
  type CopilotContext,
  type CopilotMessage,
  type CopilotServerStatus,
  type TourStep,
} from "../lib/copilot";
import type { SimulationInput } from "../lib/math";

interface Props {
  ctx: CopilotContext;
  busy: boolean;
  onNavigate: (
    tab: "dashboard" | "analytics" | "learn",
    spotlight?: "vault" | "chart" | "account" | "admin",
    persist?: boolean
  ) => void;
  onSetSimulator: (params: Partial<SimulationInput>) => void;
  onAction: (cmd: CopilotCommand) => Promise<void>;
}

const INITIAL_MSG: CopilotMessage = {
  id: "welcome",
  role: "assistant",
  source: "local",
  text: `Привет! Я **AI Vault Copilot**. Я вижу состояние контракта на devnet в реальном времени.\nНажми **«Провести тур»**, чтобы я провёл интерактивную экскурсию по всем вкладкам, или задай любой вопрос — например: *«внеси 50 токенов»* или *«покажи симулятор +50%»*.`,
};

export function VaultCopilot({ ctx, busy, onNavigate, onSetSimulator, onAction }: Props) {
  const [open, setOpen] = useState(false);
  const [serverStatus, setServerStatus] = useState<CopilotServerStatus>({ configured: false });
  const [messages, setMessages] = useState<CopilotMessage[]>([INITIAL_MSG]);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);

  // Состояние авто-экскурсии по проекту
  const [tourSteps, setTourSteps] = useState<TourStep[]>([]);
  const [tourIndex, setTourIndex] = useState<number | null>(null);
  const [tourAuto, setTourAuto] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const tourActive = tourIndex !== null && tourSteps.length > 0;
  const currentTourStep = tourActive ? tourSteps[tourIndex] : null;

  useEffect(() => {
    checkCopilotStatus().then(setServerStatus);
  }, []);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open, thinking, streamingId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const applyCommands = useCallback(
    (cmds: CopilotCommand[]) => {
      for (const c of cmds) {
        if (c.type === "navigate") onNavigate(c.tab, c.spotlight);
        if (c.type === "set_simulator") onSetSimulator(c.params);
      }
    },
    [onNavigate, onSetSimulator]
  );

  const stopTour = useCallback(() => {
    abortRef.current?.abort();
    setTourIndex(null);
    setTourSteps([]);
    setThinking(false);
    setStreamingId(null);
    onNavigate("dashboard", undefined, false);
  }, [onNavigate]);

  const presentTourStep = useCallback(
    async (steps: TourStep[], idx: number) => {
      const step = steps[idx];
      if (!step) {
        setTourIndex(null);
        setTourSteps([]);
        return;
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setTourIndex(idx);
      onNavigate(step.tab, step.spotlight, true);
      if (step.commands) applyCommands(step.commands);

      const msgId = `tour-${step.id}-${Date.now()}`;
      setThinking(true);
      setStreamingId(msgId);
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          role: "assistant",
          text: "",
          source: "local",
        },
      ]);

      await streamLocalText(
        step.commentary,
        (visible) => {
          setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, text: visible } : m)));
        },
        ctrl.signal,
        16
      );

      if (!ctrl.signal.aborted) {
        setThinking(false);
        setStreamingId(null);
      }
    },
    [applyCommands, onNavigate]
  );

  const startTour = () => {
    const steps = buildTourSteps(ctx);
    setTourSteps(steps);
    setTourAuto(true);
    setOpen(true);
    presentTourStep(steps, 0);
  };

  const nextTourStep = useCallback(() => {
    if (tourIndex === null) return;
    if (tourIndex + 1 >= tourSteps.length) {
      stopTour();
      setMessages((prev) => [
        ...prev,
        {
          id: `tour-done-${Date.now()}`,
          role: "assistant",
          source: "local",
          text: "Экскурсия завершена! Теперь можешь задать любой вопрос или попробовать внести токены прямо из чата.",
        },
      ]);
      return;
    }
    presentTourStep(tourSteps, tourIndex + 1);
  }, [presentTourStep, stopTour, tourIndex, tourSteps]);

  // Автопереход к следующему шагу экскурсии после завершения печати комментария
  useEffect(() => {
    if (!tourActive || !tourAuto || thinking || streamingId !== null) return;
    const t = setTimeout(() => {
      nextTourStep();
    }, 6500);
    return () => clearTimeout(t);
  }, [tourActive, tourAuto, thinking, streamingId, tourIndex, nextTourStep]);

  const sendPrompt = async (textOverride?: string) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || thinking) return;
    if (tourActive) {
      setTourIndex(null);
      setTourSteps([]);
    }
    if (!textOverride) setInput("");

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const userMsg: CopilotMessage = { id: `u-${Date.now()}`, role: "user", text: prompt };
    const assistantId = `a-${Date.now()}`;
    const nextHistory = [...messages, userMsg];
    setMessages([
      ...nextHistory,
      {
        id: assistantId,
        role: "assistant",
        text: "",
        source: serverStatus.configured ? "deepseek" : "local",
      },
    ]);
    setThinking(true);
    setStreamingId(assistantId);

    try {
      const reply = await askCopilotStream(
        nextHistory,
        prompt,
        ctx,
        (visible) => {
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, text: visible } : m)));
        },
        ctrl.signal
      );

      if (ctrl.signal.aborted) return;
      applyCommands(reply.commands);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, text: reply.text, commands: reply.commands, source: reply.source }
            : m
        )
      );
    } catch (e: any) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                source: "local",
                text: `Ошибка DeepSeek API: ${e?.message || String(e)}. Проверьте DEEPSEEK_API_KEY в app/.env.local и перезапустите dev-сервер.`,
              }
            : m
        )
      );
    } finally {
      setThinking(false);
      setStreamingId(null);
    }
  };

  const modeLabel = serverStatus.configured
    ? `DeepSeek (${serverStatus.model || "deepseek-chat"}) · Streaming`
    : "Локальный режим · добавь DEEPSEEK_API_KEY в app/.env.local";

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
                  className={tourActive ? "small-btn" : "ghost small-btn"}
                  onClick={tourActive ? stopTour : startTour}
                >
                  {tourActive ? "Стоп тур" : "Провести тур"}
                </button>
                <button
                  type="button"
                  className="ghost small-btn"
                  onClick={() => {
                    if (tourActive) stopTour();
                    setMessages([INITIAL_MSG]);
                  }}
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

            {tourActive && currentTourStep && (
              <div className="tour-bar">
                <div className="tour-bar-info">
                  <span className="tour-badge">
                    Шаг {(tourIndex ?? 0) + 1} / {tourSteps.length}
                  </span>
                  <strong>{currentTourStep.title}</strong>
                </div>
                <div className="btn-group">
                  <button
                    type="button"
                    className="ghost small-btn"
                    onClick={() => setTourAuto((a) => !a)}
                    title="Автоматический переход к следующему шагу"
                  >
                    {tourAuto ? "Авто: вкл" : "Авто: выкл"}
                  </button>
                  <button type="button" className="small-btn" onClick={nextTourStep}>
                    {(tourIndex ?? 0) + 1 >= tourSteps.length ? "Завершить" : "Далее →"}
                  </button>
                </div>
              </div>
            )}

            <div className="copilot-messages" ref={listRef}>
              {messages.map((m) => {
                const actionCmds = (m.commands ?? []).filter((c) => renderActionLabel(c) !== null);
                const isStreaming = m.id === streamingId;
                return (
                  <div key={m.id} className={`copilot-msg ${m.role}`}>
                    <div className="copilot-bubble">
                      {m.text || (isStreaming ? "Думаю и проверяю devnet…" : "")}
                      {isStreaming && m.text && <span className="typing-cursor" aria-hidden="true" />}
                    </div>
                    {actionCmds.length > 0 && !isStreaming && (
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
            </div>

            <div className="copilot-chips">
              {!tourActive && (
                <button type="button" className="chip-btn chip-accent" disabled={thinking} onClick={startTour}>
                  ✦ Провести тур
                </button>
              )}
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
