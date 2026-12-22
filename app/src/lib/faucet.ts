export interface FaucetResponse {
  signature: string;
  amount: number;
  solSent: boolean;
  tokenSymbol: string;
}

/** Проверяет, доступен ли локальный dev-эндпоинт /api/faucet (работает только в yarn app:dev). */
export async function checkFaucetAvailable(): Promise<boolean> {
  if (!import.meta.env.DEV) return false;
  try {
    const res = await fetch("/api/faucet/status");
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.available);
  } catch {
    return false;
  }
}

/** Запрашивает тестовые TOKEN_A (и 0.02 SOL при необходимости) через серверный dev-прокси Vite. */
export async function requestDevFaucet(address: string, amount = 1000): Promise<FaucetResponse> {
  const res = await fetch("/api/faucet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address, amount }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Faucet error (${res.status})`);
  }
  return data as FaucetResponse;
}

