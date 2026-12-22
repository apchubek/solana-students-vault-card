import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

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
            messages: [
              { role: "system", content: String(body.systemPrompt ?? "") },
              ...(Array.isArray(body.messages) ? body.messages : []),
            ],
          }),
        });

        const data: any = await response.json();
        res.setHeader("Content-Type", "application/json");
        if (!response.ok) {
          res.statusCode = response.status;
          res.end(JSON.stringify({ error: data?.error?.message || `DeepSeek API error (${response.status})` }));
          return;
        }

        const text = data?.choices?.[0]?.message?.content ?? "";
        res.end(JSON.stringify({ text }));
      } catch (err: any) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: err?.message || "Copilot proxy error" }));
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
    plugins: [react(), deepseekProxyPlugin(mergedEnv)],
    // web3.js и anchor местами обращаются к `global` (как в Node)
    define: { global: "globalThis" },
    server: { port: 5173 },
    build: { chunkSizeWarningLimit: 1000 }, // web3.js + anchor весят ~630 КБ, это нормально
  };
});
