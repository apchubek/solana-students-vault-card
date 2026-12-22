import { beforeEach, describe, expect, it } from "vitest";
import { devWallet } from "./wallet";

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  };
}

describe("devWallet (Алиса / Боб)", () => {
  beforeEach(() => {
    (globalThis as any).localStorage = makeMemoryStorage();
  });

  it("создаёт два разных постоянных кошелька для Алисы и Боба", () => {
    const alice1 = devWallet("alice");
    const bob1 = devWallet("bob");
    expect(alice1.name).toContain("Алиса");
    expect(bob1.name).toContain("Боб");
    expect(alice1.publicKey.toBase58()).not.toBe(bob1.publicKey.toBase58());

    // Повторный вызов возвращает те же ключи из localStorage
    const alice2 = devWallet("alice");
    const bob2 = devWallet("bob");
    expect(alice2.publicKey.toBase58()).toBe(alice1.publicKey.toBase58());
    expect(bob2.publicKey.toBase58()).toBe(bob1.publicKey.toBase58());
  });
});

