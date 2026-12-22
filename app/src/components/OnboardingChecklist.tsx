import { motion } from "framer-motion";
import type { UserView, VaultView } from "../lib/vault";

interface Props {
  connected: boolean;
  vault: VaultView;
  user: UserView | null;
  hasYieldHistory: boolean;
}

export function OnboardingChecklist({ connected, vault, user, hasYieldHistory }: Props) {
  const steps = [
    { label: "Кошелёк", done: connected },
    { label: "UserCard", done: Boolean(user?.card) },
    { label: "Депозит", done: Boolean((user?.card?.deposited ?? 0n) > 0n || (user?.shares ?? 0n) > 0n) },
    {
      label: "Рост / Стратегия",
      done: Boolean(
        hasYieldHistory ||
          vault.inMarket ||
          (vault.totalShares > 0n && vault.totalTokens > vault.totalShares)
      ),
    },
    {
      label: "Вывод / Финал",
      done: Boolean(user?.card && user.card.shares === 0n && hasYieldHistory),
    },
  ];

  const doneCount = steps.filter((s) => s.done).length;
  const pct = Math.round((doneCount / steps.length) * 100);

  return (
    <motion.section
      className="card checklist-card"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div className="card-header-row" style={{ marginBottom: 10 }}>
        <h2 style={{ marginBottom: 0 }}>Путь инвестора</h2>
        <span className="muted small">
          Выполнено {doneCount} из {steps.length} ({pct}%)
        </span>
      </div>

      <div className="checklist-progress">
        <motion.div
          className="checklist-progress-fill"
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>

      <div className="checklist-steps">
        {steps.map((step, idx) => (
          <div key={step.label} className={step.done ? "check-pill done" : "check-pill"}>
            <span className="check-dot">{step.done ? "✓" : idx + 1}</span>
            <span>{step.label}</span>
          </div>
        ))}
      </div>
    </motion.section>
  );
}

