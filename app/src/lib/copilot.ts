import { TOKEN_MINT, TOKEN_SYMBOL } from "../config";
import { formatAmount } from "./amount";
import type { VaultHistoryItem } from "./history";
import { calcUserPosition, previewShares, type SimulationInput } from "./math";
import type { UserView, VaultView } from "./vault";

export type AiProvider = "gemini" | "openai";

export interface AiSettings {
  provider: AiProvider;
  apiKey: string;
  model?: string;
  openaiBaseUrl?: string;
}

export type CopilotCommand =
  | { type: "navigate"; tab: "dashboard" | "analytics" | "learn"; spotlight?: "vault" | "chart" | "account" | "admin" }
  | { type: "propose_create_card" }
  | { type: "propose_deposit"; amount: number }
  | { type: "propose_withdraw"; shares: number }
  | { type: "propose_withdraw_all" }
  | { type: "propose_close_card" }
  | { type: "propose_yield"; amount: number }
  | { type: "set_simulator"; params: Partial<SimulationInput> };

export interface CopilotMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  commands?: CopilotCommand[];
  source?: "gemini" | "openai" | "local";
}

export interface CopilotContext {
  vault: VaultView | null | undefined;
  user: UserView | null;
  walletAddress?: string;
  isAdmin: boolean;
  history: VaultHistoryItem[];
}

const STORAGE_KEY = "simple-vault:ai-settings";

export function loadAiSettings(): AiSettings {
  const envGemini = import.meta.env.VITE_GEMINI_API_KEY as string | undefined;
  const envOpenAi = import.meta.env.VITE_OPENAI_API_KEY as string | undefined;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiSettings>;
      return {
        provider: parsed.provider === "openai" ? "openai" : "gemini",
        apiKey: parsed.apiKey ?? (parsed.provider === "openai" ? envOpenAi ?? "" : envGemini ?? ""),
        model: parsed.model,
        openaiBaseUrl: parsed.openaiBaseUrl,
      };
    }
  } catch {
    // ignore invalid localStorage
  }
  if (envOpenAi && !envGemini) return { provider: "openai", apiKey: envOpenAi };
  return { provider: "gemini", apiKey: envGemini ?? "" };
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function buildVaultSystemPrompt(ctx: CopilotContext): string {
  const v = ctx.vault;
  const sharePrice = v && v.totalShares > 0n ? (Number(v.totalTokens) / Number(v.totalShares)).toFixed(4) : "1.0000";
  const dec = v?.decimals ?? 6;
  const vaultSummary = v
    ? [
        `TVL: ${formatAmount(v.totalTokens, dec)} ${TOKEN_SYMBOL}`,
        `Total shares: ${formatAmount(v.totalShares, 6)}`,
        `Цена 1 share: ${sharePrice} ${TOKEN_SYMBOL}`,
        `Комиссия депозита: ${(v.feeBps / 100).toFixed(2)}% (${v.feeBps} bps)`,
        `Мин. депозит: ${formatAmount(v.minDeposit, dec)} ${TOKEN_SYMBOL}`,
        `На паузе (isPaused): ${v.isPaused}`,
        `В рынке Raydium (inMarket): ${v.inMarket}, позиция открыта: ${v.positionOpen}`,
        `Собрано комиссий (A / B): ${formatAmount(v.feesCollectedA, dec)} / ${formatAmount(v.feesCollectedB, dec)}`,
      ].join("\n")
    : "Vault ещё не инициализирован на devnet.";

  let userSummary = "Кошелёк пользователя не подключён.";
  if (ctx.walletAddress && ctx.user && v) {
    const pos = calcUserPosition(ctx.user.shares, ctx.user.card?.deposited ?? 0n, v.totalTokens, v.totalShares);
    userSummary = [
      `Адрес: ${ctx.walletAddress} (админ: ${ctx.isAdmin ? "ДА" : "НЕТ"})`,
      `SOL: ${ctx.user.sol.toFixed(4)}`,
      `${TOKEN_SYMBOL} на кошельке: ${formatAmount(ctx.user.tokens, dec)}`,
      `Мои shares: ${formatAmount(ctx.user.shares, 6)}`,
      `UserCard создана: ${ctx.user.card ? "ДА" : "НЕТ"}`,
      ctx.user.card ? `Внесено по карточке: ${formatAmount(ctx.user.card.deposited, dec)} ${TOKEN_SYMBOL}` : "",
      `Текущая стоимость shares: ${formatAmount(pos.currentValue, dec)} ${TOKEN_SYMBOL}`,
      `PnL: ${pos.pnl >= 0n ? "+" : "-"}${formatAmount(pos.pnl < 0n ? -pos.pnl : pos.pnl, dec)} (${pos.pnlPct.toFixed(2)}%), доля в пуле: ${pos.poolSharePct.toFixed(2)}%`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return `Ты — AI Vault Copilot, умный DeFi-куратор и гид по учебно-практическому Solana-проекту "Simple Vault" (Anchor 0.31.1 + Raydium CLMM CPI + React).
Отвечай кратко, дружелюбно, на русском языке, опираясь ТОЛЬКО на реальные цифры ниже. Никогда не выдумывай транзакции или балансы.

АРХИТЕКТУРА ПРОЕКТА:
- Токен: ${TOKEN_SYMBOL} (${TOKEN_MINT.toBase58()}).
- Инструкции: initialize_vault, create_user_card (UserCard PDA), deposit (комиссия fee_bps -> fee_wallet, минт shares), withdraw / withdraw_all, close_user_card (возврат SOL ренты при 0 shares), distribute_yield (админ начисляет доход в ${TOKEN_SYMBOL} без выпуска shares -> цена share растёт), set_deposit_config, set_paused.
- Raydium CLMM (недели 12–13): add_pair_token, swap (до 50% TOKEN_A за раз), open_position, increase_liquidity, collect_fees, close_position, sync_vault. Пока in_market=true, deposit/withdraw заблокированы.
- Вкладки сайта: "dashboard" (состояние vault, график TradingView, счёт, админка), "analytics" (шкала Raydium CLMM и история), "learn" (схема 4 шагов, симулятор доходности, инспектор PDA).

ТЕКУЩЕЕ СОСТОЯНИЕ VAULT (DEVNET):
${vaultSummary}

СОСТОЯНИЕ ПОЛЬЗОВАТЕЛЯ:
${userSummary}

ДОСТУПНЫЕ ИНТЕРАКТИВНЫЕ КОМАНДЫ:
Если пользователь просит показать раздел сайта, подсветить блок, внести/вывести токены, создать/закрыть карточку, начислить доходность или изменить симулятор — добавь в конец ответа один или несколько блоков формата:
\`\`\`action
{"type":"propose_deposit","amount":50}
\`\`\`
Разрешённые JSON-объекты:
- {"type":"navigate","tab":"dashboard"|"analytics"|"learn","spotlight":"vault"|"chart"|"account"|"admin"}
- {"type":"propose_create_card"}
- {"type":"propose_deposit","amount":<число в ${TOKEN_SYMBOL}>}
- {"type":"propose_withdraw","shares":<число shares>}
- {"type":"propose_withdraw_all"}
- {"type":"propose_close_card"}
- {"type":"propose_yield","amount":<число в ${TOKEN_SYMBOL}>} (только если пользователь админ)
- {"type":"set_simulator","params":{"aliceDeposit":100,"bobDeposit":200,"feePct":1,"yieldPct":40}}`;
}

/** Вырезает ```action ... ``` блоки из ответа LLM и возвращает чистый текст + команды. */
export function parseCopilotReply(raw: string): { text: string; commands: CopilotCommand[] } {
  const commands: CopilotCommand[] = [];
  const cleanText = raw
    .replace(/```action\s*([\s\S]*?)```/gi, (_, jsonStr) => {
      try {
        const parsed = JSON.parse(String(jsonStr).trim());
        if (parsed && typeof parsed.type === "string") {
          commands.push(parsed as CopilotCommand);
        }
      } catch {
        // игнорируем невалидный JSON
      }
      return "";
    })
    .trim();

  return { text: cleanText || "Готово! Выбери действие ниже.", commands };
}

/** Локальный интеллектуальный режим (работает мгновенно даже без API-ключа). */
export function localSmartFallback(prompt: string, ctx: CopilotContext): { text: string; commands: CopilotCommand[] } {
  const q = prompt.toLowerCase();
  const v = ctx.vault;
  const dec = v?.decimals ?? 6;
  const sharePrice = v && v.totalShares > 0n ? Number(v.totalTokens) / Number(v.totalShares) : 1;

  // 1. Симулятор с процентом (например "симулятор +40%" или "прибыль 60%")
  if (/симулятор|песочниц|смоделируй/.test(q)) {
    const pctMatch = q.match(/([+-]?\d+)\s*%/);
    const yieldPct = pctMatch ? Math.max(-30, Math.min(100, Number(pctMatch[1]))) : 40;
    return {
      text: `Открываю интерактивный симулятор и ставлю доходность стратегии **${yieldPct >= 0 ? `+${yieldPct}%` : `${yieldPct}%`}** — покрути слайдеры, чтобы увидеть пересчёт цены share и долей Алисы/Боба.`,
      commands: [
        { type: "set_simulator", params: { yieldPct } },
        { type: "navigate", tab: "learn" },
      ],
    };
  }

  // 2. Запрос на депозит ("внеси 50", "купить/вложить 100")
  const depMatch = q.match(/(?:внес|депозит|пополн|влож|куп)\S*\s+(\d+(?:[.,]\d+)?)/);
  if (depMatch) {
    const amt = Number(depMatch[1].replace(",", "."));
    if (amt > 0 && v) {
      const raw = BigInt(Math.round(amt * 10 ** dec));
      const estShares = previewShares(raw, v.totalTokens, v.totalShares, v.feeBps);
      return {
        text: `За **${amt} ${TOKEN_SYMBOL}** (при комиссии ${(v.feeBps / 100).toFixed(2)}% и курсе \`${sharePrice.toFixed(4)}\`) вы получите примерно **${formatAmount(estShares, 6)} shares**. Подтвердите транзакцию кнопкой ниже:`,
        commands: [
          { type: "navigate", tab: "dashboard", spotlight: "account" },
          { type: "propose_deposit", amount: amt },
        ],
      };
    }
  }

  // 3. Вывод средств
  if (/вывед|забр|withdraw/.test(q)) {
    if (/вс[её]|all|полностью/.test(q)) {
      return {
        text: "Подготовил вывод всех ваших `shares` через `withdraw_all`. Нажмите кнопку ниже и подпишите транзакцию в кошельке:",
        commands: [
          { type: "navigate", tab: "dashboard", spotlight: "account" },
          { type: "propose_withdraw_all" },
        ],
      };
    }
    const wdMatch = q.match(/(\d+(?:[.,]\d+)?)/);
    if (wdMatch) {
      const shares = Number(wdMatch[1].replace(",", "."));
      return {
        text: `Готово к выводу **${shares} shares** (курс \`${sharePrice.toFixed(4)} ${TOKEN_SYMBOL}\`). Подтвердите ниже:`,
        commands: [
          { type: "navigate", tab: "dashboard", spotlight: "account" },
          { type: "propose_withdraw", shares },
        ],
      };
    }
  }

  // 4. Карточка / Закрытие карточки
  if (/закр.*карточ|верн.*sol|close_user_card/.test(q)) {
    return {
      text: "Закрыть `UserCard` можно, когда на ней `0 shares` — контракт вернёт ~0.001 SOL ренты на ваш кошелёк.",
      commands: [
        { type: "navigate", tab: "dashboard", spotlight: "account" },
        { type: "propose_close_card" },
      ],
    };
  }
  if (/созда.*карточ|где карточ|usercard/.test(q)) {
    return {
      text: "`UserCard` — это ваш личный PDA-аккаунт внутри vault (`[\"user_card\", vault, user]`). Подсвечиваю блок счёта:",
      commands: [
        { type: "navigate", tab: "dashboard", spotlight: "account" },
        { type: "propose_create_card" },
      ],
    };
  }

  // 5. Начисление доходности / Админка
  if (/админ|доходност|yield/.test(q)) {
    const yMatch = q.match(/(\d+(?:[.,]\d+)?)/);
    const amt = yMatch ? Number(yMatch[1].replace(",", ".")) : 25;
    const cmds: CopilotCommand[] = [{ type: "navigate", tab: "dashboard", spotlight: ctx.isAdmin ? "admin" : "vault" }];
    if (ctx.isAdmin && v && v.totalShares > 0n) cmds.push({ type: "propose_yield", amount: amt });
    return {
      text: ctx.isAdmin
        ? `Подсвечиваю **Панель администратора**. Через \`distribute_yield\` вы можете перевести **+${amt} ${TOKEN_SYMBOL}** в сейф — цена 1 share вырастет для всех держателей.`
        : "Панель администратора видна только кошельку, который создавал этот vault. Сейчас на экране показан ваш клиентский режим.",
      commands: cmds,
    };
  }

  // 6. Объяснение PnL, цены share или рекомендации («что мне сделать»)
  if (/pnl|цен|share|прибыл|состоян|что.*дела|совет|помог|рекоменд/.test(q)) {
    if (!ctx.walletAddress) {
      return {
        text: `Сейчас 1 share стоит **${sharePrice.toFixed(4)} ${TOKEN_SYMBOL}** (TVL: ${v ? formatAmount(v.totalTokens, dec) : "0"}). Подключите Phantom или тестовый кошелёк в правом верхнем углу, чтобы я проанализировал ваш счёт!`,
        commands: [{ type: "navigate", tab: "dashboard", spotlight: "vault" }],
      };
    }
    if (ctx.user && !ctx.user.card) {
      return {
        text: `Вы подключены, но **UserCard** ещё не создана. Шаг 1 — создайте карточку (стоит ~0.001 SOL ренты), а затем внесите ${TOKEN_SYMBOL}.`,
        commands: [
          { type: "navigate", tab: "dashboard", spotlight: "account" },
          { type: "propose_create_card" },
        ],
      };
    }
    if (ctx.user && v && ctx.user.shares > 0n) {
      const pos = calcUserPosition(ctx.user.shares, ctx.user.card?.deposited ?? 0n, v.totalTokens, v.totalShares);
      const pnlStr = `${pos.pnl >= 0n ? "+" : "-"}${formatAmount(pos.pnl < 0n ? -pos.pnl : pos.pnl, dec)} ${TOKEN_SYMBOL} (${pos.pnlPct.toFixed(2)}%)`;
      return {
        text: `Сейчас ваша доля в vault — **${pos.poolSharePct.toFixed(2)}%** (${formatAmount(ctx.user.shares, 6)} shares). Текущая стоимость: **${formatAmount(pos.currentValue, dec)} ${TOKEN_SYMBOL}**, ваш **PnL: ${pnlStr}**. Цена выросла, так как \`total_tokens\` увеличился быстрее, чем \`total_shares\`.`,
        commands: [{ type: "navigate", tab: "dashboard", spotlight: "chart" }],
      };
    }
    if (ctx.user && ctx.user.tokens > 0n) {
      const suggest = Math.min(100, Math.floor(Number(ctx.user.tokens) / 10 ** dec));
      return {
        text: `На вашем кошельке свободно **${formatAmount(ctx.user.tokens, dec)} ${TOKEN_SYMBOL}**. Сейчас курс **${sharePrice.toFixed(4)}**, комиссия **${((v?.feeBps ?? 0) / 100).toFixed(2)}%**. Можете внести например **${suggest} ${TOKEN_SYMBOL}**:`,
        commands: [
          { type: "navigate", tab: "dashboard", spotlight: "account" },
          { type: "propose_deposit", amount: suggest },
        ],
      };
    }
    return {
      text: `На кошельке пока 0 ${TOKEN_SYMBOL}. Выполните в терминале \`yarn faucet ${ctx.walletAddress}\`, и я сразу помогу сделать первый депозит!`,
      commands: [{ type: "navigate", tab: "dashboard", spotlight: "account" }],
    };
  }

  // 7. Raydium CLMM / История / График
  if (/raydium|clmm|график|истори|пул|сделк/.test(q)) {
    return {
      text: "Переключаю на вкладку **CLMM и История** — там видна шкала ценового диапазона Raydium CLMM и лента реальных devnet-транзакций.",
      commands: [{ type: "navigate", tab: "analytics" }],
    };
  }

  return {
    text: `Я AI-куратор **Simple Vault** (локальный режим — для свободного общения подключите ключ Gemini или OpenAI через ⚙️). Я могу:\n• Объяснить цену share (\`${sharePrice.toFixed(4)} ${TOKEN_SYMBOL}\`) и ваш PnL\n• Предложить депозит (*«внеси 50»*) или вывод (*«выведи всё»*)\n• Открыть симулятор (*«симулятор +50%»*) или подсветить нужный блок.`,
    commands: [{ type: "navigate", tab: "learn" }],
  };
}

export async function askCopilot(
  historyMessages: CopilotMessage[],
  userPrompt: string,
  ctx: CopilotContext,
  settings: AiSettings
): Promise<{ text: string; commands: CopilotCommand[]; source: "gemini" | "openai" | "local" }> {
  const key = settings.apiKey.trim();
  if (!key) {
    return { ...localSmartFallback(userPrompt, ctx), source: "local" };
  }

  const systemPrompt = buildVaultSystemPrompt(ctx);
  const recent = historyMessages.slice(-8);

  if (settings.provider === "gemini") {
    const model = settings.model?.trim() || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const contents = [
      ...recent.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.text }],
      })),
      { role: "user", parts: [{ text: userPrompt }] },
    ];
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json?.error?.message || `Gemini API error (${res.status})`);
    }
    const rawText = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") ?? "";
    return { ...parseCopilotReply(rawText), source: "gemini" };
  }

  // OpenAI / OpenAI-compatible API
  const base = (settings.openaiBaseUrl?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = settings.model?.trim() || "gpt-4o-mini";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_tokens: 700,
      messages: [
        { role: "system", content: systemPrompt },
        ...recent.map((m) => ({ role: m.role, content: m.text })),
        { role: "user", content: userPrompt },
      ],
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error?.message || `OpenAI API error (${res.status})`);
  }
  const rawText = json?.choices?.[0]?.message?.content ?? "";
  return { ...parseCopilotReply(rawText), source: "openai" };
}

