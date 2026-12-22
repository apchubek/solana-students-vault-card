# Simple Vault — Solana Anchor + Raydium CLMM + Web UI

![Anchor](https://img.shields.io/badge/Anchor-0.31.1-5b3fd6?style=flat-square)
![Solana](https://img.shields.io/badge/Solana-Devnet-14F195?style=flat-square&logo=solana&logoColor=black)
![Raydium](https://img.shields.io/badge/Raydium-CLMM_CPI-38BDF8?style=flat-square)
![Frontend](https://img.shields.io/badge/Frontend-React_+_Vite-61DAFB?style=flat-square&logo=react&logoColor=black)

Учебный и практический DeFi-контракт **SPL-Token Vault** на Solana (Anchor 0.31.1) с личными карточками пользователей, комиссиями, паузой, интеграцией с пулами концентрированной ликвидности **Raydium CLMM** через CPI и полноценным **Web-интерфейсом (React + Vite)**.

- **Program ID (Devnet):** `GTNevcsACWZWWH1PMYbKmtcZCS5NJfgqUGnjNunqwNfT`
- **Актуальная ветка:** `main` и `students-vault-card` синхронизированы.

---

## Содержание

1. [Прогресс по неделям (8–14)](#прогресс-по-неделям-814)
2. [Выполненные практические задания (1–9)](#выполненные-практические-задания-19)
3. [Архитектура контракта и инструкции](#архитектура-контракта-и-инструкции)
4. [Web-интерфейс (Неделя 14)](#web-интерфейс-неделя-14)
5. [Структура проекта](#структура-проекта)
6. [Быстрый старт и тестирование](#быстрый-старт-и-тестирование)
7. [Справочник ошибок](#справочник-ошибок)

---

## Прогресс по неделям (8–14)

| Неделя | Тема | Что реализовано | Основные файлы |
|---|---|---|---|
| **8** | Инициализация Vault и UserCard | `VaultState`, `vault_token_account`, `share_mint`, личная карточка `UserCard` PDA | [`programs/simple_vault/src/lib.rs`](programs/simple_vault/src/lib.rs) |
| **9** | Депозит и выпуск shares | `deposit(amount)`, расчёт долей 1:1 и пропорционально TVL | [`programs/simple_vault/src/lib.rs`](programs/simple_vault/src/lib.rs) |
| **10** | Вывод средств и CPI | `withdraw(shares)` с CPI `burn` и `transfer` (подпись vault PDA) | [`tests/vault.ts`](tests/vault.ts) |
| **11** | Свой CLMM-пул на Raydium | Скрипт создания `TOKEN_A`/`TOKEN_B` и CLMM-пула на devnet | [`scripts/create-clmm-pool.ts`](scripts/create-clmm-pool.ts) |
| **12** | Swap через Raydium CPI | `add_pair_token`, `swap` (`swap_v2` CPI), блокировка `InMarket`, лимит 50% | [`programs/simple_vault/src/raydium.rs`](programs/simple_vault/src/raydium.rs) |
| **13** | Позиция в CLMM-пуле | `open_position`, `increase_liquidity`, `collect_fees`, `close_position`, `sync_vault` | [`tests/raydium.ts`](tests/raydium.ts) |
| **14** | Web-интерфейс (MVP+) и скрипты | React/Vite сайт в `app/`, админ-панель, `setup-demo`, `faucet`, unit-тесты `vitest` | [`app/`](app), [`scripts/`](scripts) |

---

## Выполненные практические задания (1–9)

Все 9 практических заданий из программы курса реализованы в смарт-контракте, покрыты интеграционными тестами и интегрированы в Web UI:

| № | Задание | Контракт | Тесты | Web UI (`app/`) |
|---|---|---|---|---|
| **1** | Комиссия при депозите (`fee_bps` → `fee_wallet`) | `deposit`, `set_deposit_config`, `set_fee_wallet` в `lib.rs` | `tests/vault.ts` (1% комиссия на 3 юзерах) | `previewShares` с `feeBps`, показ в статистике и админке |
| **2** | Минимальный депозит (`min_deposit`) | Проверка `amount >= min_deposit`, `set_min_deposit` | `tests/vault.ts` (`DepositTooSmall`) | Валидация в `ActionForm` и настройка в админке |
| **3** | Пауза операций (`is_paused`) | Проверка `!is_paused` в `deposit` и `withdraw`, `set_paused` | `tests/vault.ts` (`VaultPaused`, `Unauthorized`) | Бейдж «На паузе», блокировка форм, кнопка в админке |
| **4** | Тест: 3 пользователя вносят разные суммы → всё выводят → vault пуст | `deposit`, `withdraw_all` | `tests/vault.ts` (проверка `totalTokens = 0`, `totalShares = 0`) | — |
| **5** | Инструкция `withdraw_all` (вывод всех shares за 1 вызов) | `withdraw_all` + общий хелпер `execute_withdraw` | `tests/vault.ts` | Кнопка «Вывести всё (`withdraw_all`)» |
| **6** | Закрытие `UserCard` при `shares == 0` с возвратом ренты | `close_user_card` (`close = user`, `SharesRemaining`) | `tests/vault.ts` | Кнопка «Закрыть карточку (вернуть SOL)» |
| **7** | *(нед. 12)* Ограничение `swap`: не более 50% `TOKEN_A` за раз | Проверка `amount_in <= balance / 2` в `raydium.rs` | `tests/raydium.ts` (`SwapLimitExceeded`) | Перевод ошибки `SwapLimitExceeded` в `errors.ts` |
| **8** | *(нед. 13)* Инструкция `increase_liquidity` в открытую позицию | `increase_liquidity` (`increase_liquidity_v2` CPI) | `tests/raydium.ts` (проверка роста ликвидности) | — |
| **9** | *(нед. 13)* Учёт собранных комиссий в `VaultState` | Поля `fees_collected_a`, `fees_collected_b` в `collect_fees` и `deposit` | `tests/vault.ts`, `tests/raydium.ts` | Отображение «Собрано комиссий (A / B)» |

---

## Архитектура контракта и инструкции

### Схема взаимодействия

```
  Браузер (app/) ── Phantom / Dev Wallet ──► Anchor Program (simple_vault)
        ▲                                              │
        │                                    ┌─────────┴──────────┐
        │                                    ▼                    ▼
        └── чтение PDA и балансов ◄── SPL Token Program    Raydium CLMM CPI
```

### Основные инструкции

- **Пользовательские:**
  - `initialize_vault` — создаёт `VaultState`, `vault_token_account` и `share_mint` (6 decimals).
  - `create_user_card` — создаёт личный PDA `UserCard` (`["user_card", vault_state, user]`).
  - `deposit(amount)` — проверка паузы, `in_market` и `min_deposit` → удержание комиссии `fee_bps` на `fee_wallet` → минт shares.
  - `withdraw(shares_amount)` — сжигание shares → перевод `TOKEN_A` из vault пользователю.
  - `withdraw_all` — вывод 100% shares пользователя одной инструкцией.
  - `close_user_card` — закрытие `UserCard` при нулевых shares с возвратом SOL-ренты.
- **Административные (управление депозитами, безопасностью, ролями и доходностью):**
  - `set_deposit_config(fee_bps, min_deposit, is_paused)` — настройка параметров vault.
  - `set_fee_wallet(fee_wallet)` / `set_paused(is_paused)` / `set_min_deposit(min_deposit)`.
  - `set_lockup(lockup_secs)` — **Withdraw Cooldown / Lockup** (защита от входа перед `distribute_yield`, хранит `last_deposit_ts` в `UserCard`).
  - `set_performance_fee(performance_fee_bps)` — **Performance Fee** (комиссия с начисляемой прибыли на `fee_wallet`, макс. 50%).
  - `set_strategist(new_strategist)` — **разделение ролей (`admin` vs `strategist`)**: стратег может управлять позициями Raydium CLMM и вызывать `distribute_yield`, но не имеет прав менять `fee_wallet`, паузу, комиссии или админа.
  - `transfer_admin(new_admin)` — передача прав администратора vault на другой кошелёк.
  - `distribute_yield(amount)` — зачисление прибыли в `TOKEN_A` в vault без минта новых shares (доступно админу и стратегу; автоматически удерживает `performance_fee_bps` на `fee_wallet`).
- **События (`#[event]`):**
  - `VaultSnapshotEvent` — фиксирует `action`, `user`, `amount`, `total_tokens`, `total_shares`, `timestamp` при инициализации, депозите, выводе, начислении доходности, сборе комиссий и синхронизации.
- **Raydium CLMM (Недели 12–13, режим «в рынке» `in_market`):**
  - `add_pair_token` — регистрирует `TOKEN_B` и создаёт `vault_token_account_b`.
  - `swap(amount_in, min_amount_out, a_to_b)` — обмен через Raydium `swap_v2` (для `A → B` лимит ≤ 50% баланса; `u64::MAX` обменивает весь остаток).
  - `open_position(...)` — открытие концентрированной позиции (NFT принадлежит vault PDA).
  - `increase_liquidity(...)` — добавление ликвидности в открытую позицию.
  - `collect_fees` — сбор торговых комиссий пула без снятия ликвидности + учёт в `fees_collected_a/b`.
  - `close_position(amount_0_min, amount_1_min)` — вывод ликвидности, закрытие позиции и возврат ренты админу.
  - `sync_vault` — проверка закрытой позиции и `TOKEN_B == 0`, пересчёт `total_tokens` по реальному балансу `TOKEN_A`, выход из режима `in_market`.

### PDAs (Seeds)

| Аккаунт | Seeds | Назначение |
|---|---|---|
| `vault_state` | `["vault", token_mint]` | Состояние vault, настройки комиссий/паузы, Raydium-ссылки |
| `vault_token_account` | `["vault_tokens", token_mint]` | Токен-аккаунт vault для `TOKEN_A` |
| `vault_token_account_b` | `["vault_tokens_b", token_mint]` | Токен-аккаунт vault для `TOKEN_B` |
| `share_mint` | `["share_mint", token_mint]` | Mint share-токенов (authority — vault PDA) |
| `user_card` | `["user_card", vault_state, user]` | Личная карточка пользователя |

---

## Web-интерфейс (Неделя 14)

Фронтенд в директории [`app/`](app) написан на **React + TypeScript + Vite** и работает напрямую с devnet:

- Подключение кошелька **Phantom** или **мульти-кошелька «Алиса / Боб»** в dev-режиме (мгновенное переключение между двумя тестовыми инвесторами и Phantom в шапке сайта).
- **Кнопка «Получить 1000 TOKEN_A» (Dev Faucet):** серверный dev-эндпоинт `/api/faucet` в `vite.config.ts` выдаёт тестовые `TOKEN_A` и `0.02 SOL` прямо по клику на сайте (без передачи приватного ключа в браузер).
- **График TradingView (`lightweight-charts`):** интерактивный график цены `1 share` и `TVL` на основе реальных on-chain событий `VaultSnapshotEvent` из devnet (автоматически адаптируется под светлую и тёмную тему).
- **Ручной переключатель темы (Dark / Light) и Калькулятор прогноза:** тумблер темы в шапке с сохранением в `localStorage` + интерактивный калькулятор на дашборде (*«Если внести X TOKEN_A и стратегия даст +15%, сколько будет через месяц с учётом комиссии и курса share»*).
- **Личный счёт и PnL:** вложено (`Cost Basis`), текущая стоимость shares, нереализованная прибыль/убыток (`PnL` в `TOKEN_A` и `%`) и доля в пуле (`%`).
- **Вкладка «CLMM и История»:** визуальная шкала ценового диапазона Raydium CLMM (с чтением `PersonalPositionState` и `PoolState` on-chain), лента транзакций с фильтрами по типу операции, тумблером **«Только мои транзакции»** и экспортом в **CSV** (`Скачать отчёт CSV`).
- **Вкладка «Обучение и Симулятор»:** 4-шаговая схема архитектуры, интерактивная песочница цены shares (слайдеры депозитов, комиссии и доходности) и живой инспектор PDA-адресов на devnet.
- Управление карточкой (`create_user_card`, `close_user_card` с возвратом SOL-ренты), депозит и вывод (`withdraw` / `withdraw_all`) с точным предпросмотром на `bigint`.
- Встроенная **Панель администратора и стратега** (разделение ролей `admin` vs `strategist`): настройка комиссии депозита, минимального депозита, паузы, **Cooldown/Lockup** (с живым таймером обратного отсчёта на форме вывода), **Performance Fee**, назначение `strategist`, передача прав (`transfer_admin`) и начисление доходности (`distribute_yield`).
- **Анимации и DeFi UX (`framer-motion`):** плавные переходы вкладок, анимированные счётчики чисел (`TVL`, `shares`, цена `share`), shimmer-скелетоны, floating toast-уведомления и живой чек-лист «Путь инвестора».
- **AI Vault Copilot (`app/src/components/VaultCopilot.tsx`):** встроенный ИИ-куратор на базе **DeepSeek API с потоковым выводом (SSE Streaming)** (через серверный прокси в `vite.config.ts` и `DEEPSEEK_API_KEY` в `app/.env.local`, без хранения ключа в браузере) + локальный fallback-режим. Поддерживает интерактивную **авто-экскурсию по проекту** («Провести тур» с переключением вкладок и подсветкой блоков), знает on-chain состояние vault и PnL, управляет симулятором и предлагает кнопки транзакций по текстовым промптам.
- 39 unit-тестов (`vitest`) для математики, прогноза доходности, PnL, симулятора, фильтрации/CSV-экспорта истории, AI Copilot (streaming + тур), мульти-кошелька, PDA, балансов и ошибок контракта.

---

## Структура проекта

```
vault-dev/
├── Anchor.toml                         # Конфиг Anchor (devnet, seeds = false)
├── Cargo.toml                          # Rust workspace
├── package.json                        # Скрипты сборки, тестов, деплоя, демо и UI
├── tsconfig.json                       # TypeScript конфиг для тестов и скриптов
├── programs/simple_vault/
│   ├── Cargo.toml                      # Зависимости (anchor-spl memo, raydium-clmm-cpi)
│   └── src/
│       ├── lib.rs                      # Основной контракт (Vault, UserCard, задания 1–6)
│       └── raydium.rs                  # Интеграция с Raydium CLMM через CPI (нед. 12–13, задания 7–9)
├── scripts/
│   ├── create-clmm-pool.ts             # Неделя 11: создание токенов и CLMM-пула Raydium
│   ├── devnet.ts                       # Хелпер подключения к devnet и загрузки админа
│   ├── setup-demo-vault.ts             # Неделя 14: инициализация демо-vault для фронтенда
│   └── faucet.ts                       # Неделя 14: выдача тестовых SOL и TOKEN_A пользователю
├── tests/
│   ├── vault.ts                        # Тесты недель 8–10 + практические задания 1–6
│   └── raydium.ts                      # Тесты недель 12–13 + практические задания 7–9
└── app/                                # Неделя 14: Web-интерфейс (React + Vite + Vitest)
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── App.tsx                     # Главный экран с вкладками, PnL и Админ-панелью
        ├── components/
        │   ├── ActionForm.tsx          # Форма ввода с валидацией и предпросмотром
        │   ├── AnimatedNumber.tsx      # Анимированные числовые счётчики
        │   ├── ActivityFeed.tsx        # Лента on-chain транзакций vault
        │   ├── ClmmRangeCard.tsx       # Визуализация диапазона Raydium CLMM
        │   ├── LearnSimulator.tsx      # Обучение, интерактивный симулятор и инспектор PDA
        │   ├── OnboardingChecklist.tsx # Живой прогресс инвестора (5 шагов)
        │   ├── ToastBanner.tsx         # Всплывающие уведомления транзакций
        │   ├── VaultChart.tsx          # График цены share и TVL (TradingView lightweight-charts)
        │   ├── VaultCopilot.tsx        # AI Vault Copilot (DeepSeek SSE Streaming + Авто-экскурсия)
        │   ├── VaultSkeleton.tsx       # Shimmer-заглушки
        │   └── YieldCalculator.tsx     # Калькулятор прогноза доходности на 1 месяц
        ├── idl/                        # Синхронизированные IDL и TypeScript-типы
        └── lib/                        # vault.ts, history.ts, copilot.ts, math.ts, amount.ts, balance.ts, errors.ts, wallet.ts + тесты
```

---

## Быстрый старт и тестирование

### 1. Сборка и деплой контракта

```bash
yarn install
anchor build
yarn sync-idl
anchor deploy --provider.cluster devnet
```

### 2. Интеграционные тесты контракта (Devnet)

```bash
# Базовые тесты + задания 1–6 (комиссия, пауза, мин. депозит, 3 юзера, withdraw_all, close_user_card)
yarn test

# Тесты Raydium CLMM (недели 12–13 + лимит 50%, increase_liquidity, учёт комиссий)
npx ts-mocha -p ./tsconfig.json -t 600000 tests/raydium.ts
```

### 3. Свой пул Raydium (Неделя 11)

```bash
yarn create-pool
```

### 4. Запуск Web-интерфейса (Неделя 14)

```bash
# 1. Создать демо-vault на devnet и обновить app/src/vault-config.json
yarn setup-demo

# 2. Выдать тестовые SOL и TOKEN_A на адрес кошелька (например Phantom)
yarn faucet <ВАШ_АДРЕС_КОШЕЛЬКА> 1000

# 3. Установить зависимости UI, прогнать unit-тесты и запустить сайт
yarn --cwd app install
yarn app:test
yarn app:dev
```

Сайт откроется на `http://localhost:5173`. Production-сборка проверяется командой `yarn app:build`.

Чтобы подключить **DeepSeek API** к AI Vault Copilot (ключ остаётся только на сервере Vite и не попадает в браузер):

```bash
cp app/.env.example app/.env.local
# вставьте DEEPSEEK_API_KEY=sk-... в app/.env.local и перезапустите yarn app:dev
```

---

## Справочник ошибок

| Код ошибки | Причина | Решение |
|---|---|---|
| `ZeroAmount` | Передана сумма `0` | Укажите сумму больше нуля |
| `SharesTooSmall` / `WithdrawTooSmall` | Сумма слишком мала относительно TVL | Увеличьте сумму |
| `VaultPaused` | Vault на паузе | Админ должен снять паузу (`set_paused(false)`) |
| `DepositTooSmall` | Депозит меньше `min_deposit` | Внесите сумму `>= min_deposit` |
| `FeeWalletNotSet` / `FeeWalletMismatch` | Не задан или неверен аккаунт комиссии | Проверьте `fee_wallet` в `VaultState` |
| `SharesRemaining` | Попытка закрыть карточку с ненулевыми shares | Сначала вызовите `withdraw` или `withdraw_all` |
| `InMarket` | Средства vault в `TOKEN_B` или в CLMM-позиции | Админ должен закрыть позицию и вызвать `sync_vault` |
| `SwapLimitExceeded` | Попытка обменять `> 50%` `TOKEN_A` за один `swap` | Уменьшите сумму обмена до `≤ 50%` баланса |
| `WrongPool` / `NoOpenPosition` | Передан чужой пул или позиция | Сверьте `pool_state` и `position_nft_mint` |
| `PositionOpen` / `TokenBNotZero` | Нельзя синхронизировать vault при открытой позиции или остатке `TOKEN_B` | Закройте позицию и обменяйте весь `TOKEN_B` (`u64::MAX`) перед `sync_vault` |
| `WithdrawLocked` | Не прошло время Cooldown/Lockup после последнего депозита | Дождитесь окончания таймера `withdraw_lockup_secs` |
| `InvalidLockup` / `InvalidPerformanceFee` | Недопустимое значение lockup (> 30 дней) или performance fee (> 50%) | Укажите корректные параметры |
| `InvalidAdmin` / `InvalidStrategist` | Передан пустой (`default`) адрес при смене роли | Укажите валидный Solana-адрес |
