import { useEffect, useMemo, useRef, useState } from "react";
import { AreaSeries, ColorType, createChart, type ISeriesApi } from "lightweight-charts";
import { TOKEN_SYMBOL } from "../config";
import { buildChartSeries, type VaultHistoryItem } from "../lib/history";

interface Props {
  items: VaultHistoryItem[];
  loading: boolean;
  currentPrice: number;
  currentTvl: number;
}

export function VaultChart({ items, loading, currentPrice, currentTvl }: Props) {
  const [mode, setMode] = useState<"price" | "tvl">("price");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);

  const data = useMemo(() => buildChartSeries(items, mode), [items, mode]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    const textColor = isDark ? "#9aa1ad" : "#5d6470";
    const gridColor = isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
    const accent = isDark ? "#8c74ff" : "#5b3fd6";

    const chart = createChart(el, {
      width: el.clientWidth,
      height: 280,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      rightPriceScale: {
        borderVisible: false,
      },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: true,
      },
      crosshair: {
        horzLine: { labelBackgroundColor: accent },
        vertLine: { labelBackgroundColor: accent },
      },
    });

    const series = chart.addSeries(AreaSeries, {
      lineColor: accent,
      topColor: isDark ? "rgba(140, 116, 255, 0.35)" : "rgba(91, 63, 214, 0.28)",
      bottomColor: "rgba(91, 63, 214, 0.0)",
      lineWidth: 2,
      priceFormat: {
        type: "price",
        precision: mode === "price" ? 4 : 2,
        minMove: mode === "price" ? 0.0001 : 0.01,
      },
    });

    seriesRef.current = series;
    series.setData(data);
    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) chart.applyOptions({ width });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      seriesRef.current = null;
      chart.remove();
    };
  }, [data, mode]);

  const headline =
    mode === "price" ? `${currentPrice.toFixed(4)} ${TOKEN_SYMBOL}` : `${currentTvl.toFixed(2)} ${TOKEN_SYMBOL}`;

  return (
    <section className="card">
      <div className="card-header-row">
        <div>
          <h2 style={{ marginBottom: 2 }}>
            {mode === "price" ? "График цены 1 share" : "График TVL (объём vault)"}
          </h2>
          <p className="muted small">
            Текущее значение: <strong>{headline}</strong> · точек истории: {data.length}
            {loading ? " · обновляем…" : ""}
          </p>
        </div>
        <div className="seg-tabs" role="tablist" aria-label="Режим графика">
          <button
            type="button"
            className={mode === "price" ? "seg active" : "seg"}
            onClick={() => setMode("price")}
          >
            Цена Share
          </button>
          <button
            type="button"
            className={mode === "tvl" ? "seg active" : "seg"}
            onClick={() => setMode("tvl")}
          >
            TVL ({TOKEN_SYMBOL})
          </button>
        </div>
      </div>

      {data.length === 0 && !loading ? (
        <p className="note" style={{ marginBottom: 0 }}>
          В истории devnet пока нет событий для графика. Сделайте депозит или вывод — точка появится сразу после
          подтверждения транзакции.
        </p>
      ) : (
        <div ref={containerRef} className="chart-box" />
      )}
    </section>
  );
}

