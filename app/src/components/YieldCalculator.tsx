import { useMemo, useState } from "react";
import { TOKEN_SYMBOL } from "../config";
import { forecastDepositYield } from "../lib/math";

interface Props {
  feeBps: number;
  currentSharePrice: number;
}

const AMOUNT_PRESETS = [50, 100, 500, 1000];
const YIELD_PRESETS = [5, 15, 30, 50];

export function YieldCalculator({ feeBps, currentSharePrice }: Props) {
  const [amountInput, setAmountInput] = useState("100");
  const [yieldPct, setYieldPct] = useState(15);

  const parsedAmount = Number(amountInput.replace(",", "."));
  const depositAmount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0;

  const forecast = useMemo(
    () => forecastDepositYield(depositAmount, yieldPct, feeBps, currentSharePrice),
    [depositAmount, yieldPct, feeBps, currentSharePrice]
  );

  const profitSign = forecast.netProfit > 0 ? "+" : forecast.netProfit < 0 ? "-" : "";
  const profitAbs = Math.abs(forecast.netProfit);
  const profitClass = forecast.netProfit > 0 ? "ok-text" : forecast.netProfit < 0 ? "bad" : "";

  return (
    <section className="card">
      <div className="card-header-row">
        <div>
          <h2 style={{ marginBottom: 2 }}>Калькулятор прогноза</h2>
          <p className="muted small">
            Учитывает текущую комиссию vault ({(feeBps / 100).toFixed(2)}%) и курс 1 share ({currentSharePrice.toFixed(4)}{" "}
            {TOKEN_SYMBOL})
          </p>
        </div>
        <span className="pill">Горизонт: 1 месяц</span>
      </div>

      <div className="calc-grid">
        <div className="field">
          <label htmlFor="calc-deposit">Сумма депозита ({TOKEN_SYMBOL})</label>
          <input
            id="calc-deposit"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="100"
          />
          <div className="btn-group" style={{ marginTop: 8 }}>
            {AMOUNT_PRESETS.map((v) => (
              <button
                key={v}
                type="button"
                className={depositAmount === v ? "chip-btn chip-active" : "chip-btn"}
                onClick={() => setAmountInput(String(v))}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        <div className="slider-field">
          <label htmlFor="calc-yield">
            <span>Ожидаемая доходность стратегии</span>
            <strong>{yieldPct >= 0 ? `+${yieldPct}%` : `${yieldPct}%`}</strong>
          </label>
          <input
            id="calc-yield"
            type="range"
            min={-20}
            max={100}
            step={1}
            value={yieldPct}
            onChange={(e) => setYieldPct(Number(e.target.value))}
          />
          <div className="btn-group" style={{ marginTop: 8 }}>
            {YIELD_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={yieldPct === p ? "chip-btn chip-active" : "chip-btn"}
                onClick={() => setYieldPct(p)}
              >
                +{p}%
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="calc-summary">
        Если внести <strong>{depositAmount.toFixed(2)} {TOKEN_SYMBOL}</strong> и стратегия даст{" "}
        <strong>{yieldPct >= 0 ? `+${yieldPct}%` : `${yieldPct}%`}</strong>, через месяц у вас будет{" "}
        <strong className={profitClass}>{forecast.projectedValue.toFixed(2)} {TOKEN_SYMBOL}</strong>
        {feeBps > 0 ? ` (комиссия при входе −${forecast.feeTokens.toFixed(2)} ${TOKEN_SYMBOL})` : ""}.
      </div>

      <dl className="stats" style={{ marginBottom: 0 }}>
        <div>
          <dt>Итог через месяц</dt>
          <dd className="num">
            {forecast.projectedValue.toFixed(2)} {TOKEN_SYMBOL}
          </dd>
        </div>
        <div>
          <dt>Чистая прибыль (ROI)</dt>
          <dd className={`num ${profitClass}`}>
            {profitSign}
            {profitAbs.toFixed(2)} {TOKEN_SYMBOL} ({profitSign}
            {Math.abs(forecast.effectiveRoiPct).toFixed(2)}%)
          </dd>
        </div>
        <div>
          <dt>Получите shares</dt>
          <dd className="num">{forecast.estimatedShares.toFixed(4)} shares</dd>
        </div>
        <div>
          <dt>Прогноз цены 1 share</dt>
          <dd className="num">
            {forecast.projectedSharePrice.toFixed(4)} {TOKEN_SYMBOL}
          </dd>
        </div>
      </dl>
    </section>
  );
}

