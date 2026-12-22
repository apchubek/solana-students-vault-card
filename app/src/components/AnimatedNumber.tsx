import { useEffect, useRef, useState } from "react";
import { animate } from "framer-motion";

interface Props {
  value: number;
  decimals?: number;
  suffix?: string;
  prefix?: string;
}

/** Плавная анимация числовых показателей TVL, цены share и PnL. */
export function AnimatedNumber({ value, decimals = 2, suffix = "", prefix = "" }: Props) {
  const prevRef = useRef(value);
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const from = prevRef.current;
    prevRef.current = value;
    if (Math.abs(value - from) < 1e-9) {
      setDisplay(value);
      return;
    }
    const controls = animate(from, value, {
      duration: 0.55,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setDisplay(v),
    });
    return () => controls.stop();
  }, [value]);

  const formatted = Number.isInteger(display) && decimals === 0
    ? Math.round(display).toString()
    : Number(display.toFixed(decimals)).toString();

  return (
    <span className="num">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

