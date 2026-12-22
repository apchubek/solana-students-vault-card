import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

function expandHome(p: string): string {
  return p.replace(/^~(?=$|[\\/])/, os.homedir());
}

function loadMatchingAdmin(env: Record<string, string>, expectedAuthority: PublicKey): Keypair | null {
  const candidates = [
    env.FAUCET_WALLET,
    env.ANCHOR_WALLET,
    process.env.FAUCET_WALLET,
    process.env.ANCHOR_WALLET,
    "~/new-admin.json",
    "~/.config/solana/id.json",
  ].filter((p): p is string => Boolean(p && p.trim()));

  const seen = new Set<string>();
  for (const rawPath of candidates) {
    const resolved = path.resolve(expandHome(rawPath.trim()));
    if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
    seen.add(resolved);
    try {
      const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(resolved, "utf8"))));
      if (kp.publicKey.equals(expectedAuthority)) return kp;
    } catch {
      // пропускаем повреждённый файл
    }
  }
  return null;
}

function devFaucetPlugin(env: Record<string, string>): Plugin {
  return {
    name: "devnet-faucet-middleware",
    // Работает ТОЛЬКО в dev-режиме (`yarn app:dev`), никогда не попадает в production-бандл
    configureServer(server) {
      server.middlewares.use("/api/faucet/status", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ available: true }));
      });

      server.middlewares.use("/api/faucet", async (req: any, res: any) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Method Not Allowed" }));
          return;
        }

        try {
          const chunks: Uint8Array[] = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");

          const address = String(body.address ?? "").trim();
          const amountNum = Number(body.amount ?? 1000);
          if (!address) throw new Error("Не указан адрес кошелька.");
          if (!Number.isInteger(amountNum) || amountNum <= 0 || amountNum > 10_000) {
            throw new Error("Сумма должна быть целым числом от 1 до 10000.");
          }

          let user: PublicKey;
          try {
            user = new PublicKey(address);
          } catch {
            throw new Error(`Неверный адрес кошелька: ${address}`);
          }
          if (!PublicKey.isOnCurve(user.toBytes())) {
            throw new Error("Нужен адрес обычного кошелька (on-curve), а не PDA.");
          }

          const cfgPath = path.resolve(__dirname, "src", "vault-config.json");
          const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
          const rpcUrl = env.DEVNET_RPC || env.VITE_RPC_URL || cfg.rpcUrl || "https://api.devnet.solana.com";
          const connection = new Connection(rpcUrl, "confirmed");

          const genesis = await connection.getGenesisHash();
          if (genesis !== DEVNET_GENESIS) {
            throw new Error(`RPC ${rpcUrl} — это не devnet. Faucet работает только в devnet.`);
          }

          const tokenMint = new PublicKey(cfg.tokenMint);
          const mint = await getMint(connection, tokenMint);
          if (!mint.mintAuthority) {
            throw new Error("У токена нет mintAuthority — выпуск невозможен.");
          }

          const admin = loadMatchingAdmin(env, mint.mintAuthority);
          if (!admin) {
            throw new Error(
              `Не найден локальный ключ-файл для mintAuthority ${mint.mintAuthority.toBase58()}. ` +
                "Укажите путь в FAUCET_WALLET в app/.env.local."
            );
          }

          const rawAmount = BigInt(amountNum) * 10n ** BigInt(mint.decimals);
          const userAta = getAssociatedTokenAddressSync(tokenMint, user);
          const tx = new Transaction().add(
            createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, userAta, user, tokenMint),
            createMintToInstruction(tokenMint, userAta, admin.publicKey, rawAmount)
          );

          const minSol = 0.01 * LAMPORTS_PER_SOL;
          const sendSol = 0.02 * LAMPORTS_PER_SOL;
          const userSol = await connection.getBalance(user);
          const solSent = userSol < minSol;
          if (solSent) {
            tx.add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: user, lamports: sendSol }));
          }

          const signature = await sendAndConfirmTransaction(connection, tx, [admin], { commitment: "confirmed" });
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              signature,
              amount: amountNum,
              solSent,
              tokenSymbol: cfg.tokenSymbol || "TOKEN_A",
            })
          );
        } catch (err: any) {
          res.statusCode = 400;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        }
      });
    },
  };
}

function deepseekProxyPlugin(env: Record<string, string>): Plugin {
  const getKey = () => (env.DEEPSEEK_API_KEY || globalThis.process?.env?.DEEPSEEK_API_KEY || "").trim();
  const getModel = () => (env.DEEPSEEK_MODEL || globalThis.process?.env?.DEEPSEEK_MODEL || "deepseek-chat").trim();
  const getBase = () =>
    (env.DEEPSEEK_BASE_URL || globalThis.process?.env?.DEEPSEEK_BASE_URL || "https://api.deepseek.com")
      .trim()
      .replace(/\/+$/, "");

  const attach = (middlewares: { use: (path: string, handler: (req: any, res: any) => void) => void }) => {
    middlewares.use("/api/copilot/status", (_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ configured: Boolean(getKey()), model: getModel() }));
    });

    middlewares.use("/api/copilot", async (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end(JSON.stringify({ error: "Method Not Allowed" }));
        return;
      }

      const apiKey = getKey();
      if (!apiKey) {
        res.statusCode = 503;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ configured: false, error: "DEEPSEEK_API_KEY не задан в .env" }));
        return;
      }

      try {
        const chunks: Uint8Array[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = JSON.parse(raw || "{}");
        const wantStream = Boolean(body.stream);

        const response = await fetch(`${getBase()}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: getModel(),
            temperature: 0.4,
            max_tokens: 750,
            stream: wantStream,
            messages: [
              { role: "system", content: String(body.systemPrompt ?? "") },
              ...(Array.isArray(body.messages) ? body.messages : []),
            ],
          }),
        });

        if (!response.ok) {
          const errData: any = await response.json().catch(() => ({}));
          res.statusCode = response.status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: errData?.error?.message || `DeepSeek API error (${response.status})` }));
          return;
        }

        if (wantStream && response.body) {
          res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
          res.setHeader("Cache-Control", "no-cache, no-transform");
          res.setHeader("Connection", "keep-alive");

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let closed = false;
          req.on?.("close", () => {
            closed = true;
            reader.cancel().catch(() => {});
          });

          while (!closed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload) continue;
              if (payload === "[DONE]") {
                res.write("data: [DONE]\n\n");
                continue;
              }
              try {
                const parsed = JSON.parse(payload);
                const delta = parsed?.choices?.[0]?.delta?.content;
                if (typeof delta === "string" && delta.length > 0) {
                  res.write(`data: ${JSON.stringify({ delta })}\n\n`);
                }
              } catch {
                // пропускаем неполный/служебный чанк
              }
            }
          }

          if (!closed) {
            res.write("data: [DONE]\n\n");
            res.end();
          }
          return;
        }

        const data: any = await response.json();
        res.setHeader("Content-Type", "application/json");
        const text = data?.choices?.[0]?.message?.content ?? "";
        res.end(JSON.stringify({ text }));
      } catch (err: any) {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: err?.message || "Copilot proxy error" }));
        } else {
          res.end();
        }
      }
    });
  };

  return {
    name: "deepseek-copilot-proxy",
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}

export default defineConfig(({ mode }) => {
  const appEnv = loadEnv(mode, ".", "");
  const rootEnv = loadEnv(mode, "..", "");
  const mergedEnv = { ...rootEnv, ...appEnv };

  return {
    plugins: [react(), deepseekProxyPlugin(mergedEnv), devFaucetPlugin(mergedEnv)],
    // web3.js и anchor местами обращаются к `global` (как в Node)
    define: { global: "globalThis" },
    server: { port: 5173 },
    build: { chunkSizeWarningLimit: 1000 }, // web3.js + anchor весят ~630 КБ, это нормально
  };
});
