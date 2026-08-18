// Cloudflare Worker entrypoint.
// Webhook route: POST /webhook  (Telegram delivers updates here)
// Setup route:   GET  /setup    (registers webhook from BOT_TOKEN + worker URL)
// Health:        GET  /         (health check)
import { Bot } from "./bot";
import { KVStore } from "./store";
import { setWebhook } from "./telegram";

export interface Env {
  BOT_TOKEN: string;
  ALLOWED_UID?: string;
  STATE_SECRET?: string;
  PORT?: string | number;
  MAX_TRIES?: string | number;
  COOLDOWN?: string | number;
  STATE_KV: KVNamespace;
  // optional webhook guard
  WEBHOOK_SECRET?: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // ── Health / root ──────────────────────────────────
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return new Response("ok", { status: 200 });
    }

    // ── Set webhook (manual one-time) ──────────────────
    // GET /setup?token=xxx  → registers YOUR_WORKER_URL/webhook on the bot
    if (request.method === "GET" && url.pathname === "/setup") {
      if (!env.BOT_TOKEN) {
        return new Response("BOT_TOKEN missing", { status: 500 });
      }
      const workerUrl = url.searchParams.get("url") || request.headers.get("origin") || "";
      const webhookUrl = (workerUrl || "").replace(/\/$/, "") + "/webhook";
      try {
        await setWebhook(env.BOT_TOKEN, webhookUrl, {
          secret_token: env.WEBHOOK_SECRET || undefined,
          drop_pending: true,
        });
        return new Response("Webhook set to " + webhookUrl);
      } catch (e: any) {
        return new Response("setWebhook error: " + e?.message, { status: 500 });
      }
    }

    // ── Webhook ────────────────────────────────────────
    if (request.method === "POST" && url.pathname === "/webhook") {
      // optional guard: check X-Telegram-Bot-Api-Secret-Token
      if (env.WEBHOOK_SECRET) {
        const given = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
        if (given !== env.WEBHOOK_SECRET) {
          return new Response("unauthorized", { status: 401 });
        }
      }
      let update: any;
      try {
        update = await request.json();
      } catch {
        return new Response("bad json", { status: 400 });
      }

      const store = new KVStore(env.STATE_KV, env.STATE_SECRET || "");
      const bot = new Bot(
        {
          BOT_TOKEN: env.BOT_TOKEN,
          ALLOWED_UID: env.ALLOWED_UID,
          STATE_SECRET: env.STATE_SECRET,
          PORT: env.PORT,
          MAX_TRIES: env.MAX_TRIES,
          COOLDOWN: env.COOLDOWN,
          STATE_KV: env.STATE_KV,
          waitUntil: (p) => ctx.waitUntil(p),
        },
        store
      );

      const result = await bot.onUpdate(update);
      return result;
    }

    return new Response("not found", { status: 404 });
  },
};