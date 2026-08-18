// Bot flow logic — guided: token -> workspace -> project -> service -> mode -> rotate.
import {
  sendMessage,
  editMessageText,
  answerCallbackQuery,
  inlineKbd,
  esc,
} from "./telegram";
import type { TgInlineButton } from "./telegram";
import { RailClient, normalizeDomains, DEFAULT_GOOD_DOMAINS } from "./railway";
import type { KVStore, UserState } from "./store";

const SEP = "━".repeat(24);
const NL = "\n";

function card(title: string, body: string, emoji = "✨", footer?: string): string {
  let out = `${emoji} <b>${esc(title)}</b>${NL}${SEP}${NL}${body}`;
  if (footer) out += `${NL}${"┄".repeat(24)}${NL}${footer}`;
  return out;
}

function pickerKeyboard(
  items: { id: string; name?: string }[]
): { kb: TgInlineButton[][]; cb: Record<string, string> } {
  const rows: TgInlineButton[][] = [];
  const cb: Record<string, string> = {};
  items.forEach((it, i) => {
    const key = "a" + (i + 1);
    cb[key] = it.id;
    rows.push([{ text: esc(it.name || it.id.slice(0, 8)), callback_data: key }]);
  });
  return { kb: rows, cb };
}

export interface BotEnv {
  BOT_TOKEN: string;
  ALLOWED_UID?: string;
  STATE_SECRET?: string;
  PORT?: string | number;
  MAX_TRIES?: string | number;
  COOLDOWN?: string | number;
  STATE_KV: KVNamespace;
  waitUntil: (p: Promise<any>) => void;
}

function allowed(uid: number, env: BotEnv): boolean {
  if (!env.ALLOWED_UID) return true;
  return env.ALLOWED_UID.split(",").map((s) => s.trim()).some((s) => Number(s) === uid);
}

export class Bot {
  constructor(private env: BotEnv, private store: KVStore) {}

  // ── Message handlers (webhook entry) ─────────────────
  async onUpdate(update: any): Promise<Response> {
    // Callback query (button press)
    if (update.callback_query) {
      return this.onCallback(update.callback_query);
    }
    // Ordinary message
    if (update.message) {
      return this.onMessage(update.message);
    }
    return new Response("ok");
  }

  private async onMessage(msg: any): Promise<Response> {
    const uid: number = msg.chat?.id || msg.from?.id || 0;
    const chatId: number = msg.chat?.id || uid;
    const bot = this.env.BOT_TOKEN;
    if (!allowed(uid, this.env)) {
      await sendMessage(bot, {
        chat_id: chatId,
        text: "⛔ <b>دسترسی ندارید.</b>",
        parse_mode: "HTML",
      });
      return new Response("denied");
    }
    const text = (msg.text || "").trim();
    const firstName = msg.from?.first_name || "";

    // Commands
    if (text === "/start" || text === "🚀 شروع Setup") {
      const state = await this.store.get(uid);
      if (!state?.token) {
        await sendMessage(bot, {
          chat_id: chatId,
          text: card(
            "ربات چرخش TCP Proxy | Cloudflare Worker",
            `سلام ${esc(firstName)} 👋${NL}${NL}` +
              `این ربات TCP Proxy های Railway را می‌چرخاند.${NL}${NL}` +
              `🔑 برای شروع یک <b>توکن Railway</b> بده:${NL}` +
              `  1️⃣ <b>/token</b> را بزن${NL}` +
              `  2️⃣ توکن را بفرست${NL}` +
              `  (Railway → Settings → Tokens → New Token — نوع Account)${NL}${NL}` +
              `بعد بقیه را خودم پیش می‌برم.`,
            "🚂",
            "فقط کاربر مجاز"
          ),
          parse_mode: "HTML",
        });
        return new Response("ok");
      }
      // دارای توکن → برو به کشف workspace
      await this.startSetup(uid, chatId);
      return new Response("ok");
    }

    if (text === "/help" || text === "🆘 کمک") {
      await sendMessage(bot, {
        chat_id: chatId,
        text: card(
          "راهنما",
          `🚀 <b>شروع Setup</b> — کشف پروژه و چرخش` + NL +
          `🔑 <b>/token</b> — تنظیم توکن Railway` + NL +
          `🔑 <b>/mytoken</b> — نمایش (ماسک) توکن` + NL +
          `🔑 <b>/removetoken</b> — حذف توکن` + NL +
          `❌ <b>/cancel</b> — لغو / توقف` + NL + NL +
          `📌 <b>فلو:</b> توکن → workspace → پروژه → سرویس → حالت چرخش → اجرا`,
          "🆘"
        ),
        parse_mode: "HTML",
      });
      return new Response("ok");
    }

    if (text === "/token") {
      await this.store.set(uid, { step: "await_token" });
      await sendMessage(bot, {
        chat_id: chatId,
        text: card(
          "توکن Railway",
          "🔑 <b>توکن را بفرست.</b>" + NL + NL +
          "از اینجا بگیر:" + NL +
          "<code>Railway → Settings → Tokens → New Token</code>" + NL +
          "(نوع Account — دسترسی کامل)" + NL + NL +
          "یا برای لغو: <b>/cancel</b>",
          "🔑"
        ),
        parse_mode: "HTML",
      });
      return new Response("ok");
    }

    if (text === "/mytoken") {
      const state = await this.store.get(uid);
      if (state?.token) {
        const masked = state.token.length > 8 ? "…" + state.token.slice(-6) : "🔒";
        await sendMessage(bot, {
          chat_id: chatId,
          text: card("توکن شما", "🔑 توکن ذخیره شده: <code>" + esc(masked) + "</code>", "🔑"),
          parse_mode: "HTML",
        });
      } else {
        await sendMessage(bot, {
          chat_id: chatId,
          text: card("توکن شما", "توکن ذخیره‌ای نداری. برای ذخیره: <b>/token</b>", "🔑"),
          parse_mode: "HTML",
        });
      }
      return new Response("ok");
    }

    if (text === "/removetoken") {
      await this.store.clear(uid);
      await sendMessage(bot, {
        chat_id: chatId,
        text: "🗑 توکن ذخیره‌شده حذف شد.",
        parse_mode: "HTML",
      });
      return new Response("ok");
    }

    if (text === "/cancel") {
      await this.store.clear(uid);
      await sendMessage(bot, {
        chat_id: chatId,
        text: "❌ لغو شد." + NL + "برای شروع مجدد: <b>🚀 شروع Setup</b>",
        parse_mode: "HTML",
      });
      return new Response("ok");
    }

    // Text while awaiting token
    const state = await this.store.get(uid);
    if (state?.step === "await_token") {
      if (text.length < 10) {
        await sendMessage(bot, {
          chat_id: chatId,
          text: "⚠️ این شبیه توکن نیست. یا <b>/cancel</b>.", parse_mode: "HTML",
        });
        return new Response("ok");
      }
      await this.handleToken(uid, chatId, text);
      return new Response("ok");
    }

    await sendMessage(bot, {
      chat_id: chatId,
      text: "من متوجه نشدم 🤔" + NL + "برای راهنما: <b>/help</b>",
      parse_mode: "HTML",
    });
    return new Response("ok");
  }

  private async handleToken(uid: number, chatId: number, token: string): Promise<void> {
    const bot = this.env.BOT_TOKEN;
    const sent = await sendMessage(bot, { chat_id: chatId, text: "⏳ در حال بررسی توکن…", parse_mode: "HTML" });
    let ok = false;
    let detail = "";
    try {
      const rc = new RailClient(token, "");
      const ws = await rc.listWorkspaces();
      ok = ws.length > 0;
      detail = ws.length + " workspace";
    } catch (e: any) {
      ok = false;
      detail = e?.message?.slice(0, 150) || "error";
    }
    if (!ok) {
      await editMessageText(bot, {
        chat_id: chatId,
        message_id: sent.message_id,
        text: card("خطا در توکن", "❌ توکن معتبر نیست یا دسترسی ندارد." + NL + `<code>${esc(detail)}</code>`, "❌"),
        parse_mode: "HTML",
      });
      await this.store.set(uid, {});
      return;
    }
    await this.store.set(uid, { token, step: undefined });
    await editMessageText(bot, {
      chat_id: chatId,
      message_id: sent.message_id,
      text: card("توکن Railway ذخیره شد", `✅ توکن معتبر است — <b>ذخیره شد</b>.` + NL + `(${esc(detail)})` + NL + NL + "حالا <b>🚀 شروع Setup</b> را بزن.", "✅"),
      parse_mode: "HTML",
    });
  }

  // ── Guided flow steps ────────────────────────────────
  private async startSetup(uid: number, chatId: number): Promise<void> {
    const bot = this.env.BOT_TOKEN;
    const state = (await this.store.get(uid)) || {};
    if (!state.token) {
      await sendMessage(bot, { chat_id: chatId, text: "🔑 اول <b>/token</b> را بزن.", parse_mode: "HTML" });
      return;
    }
    const sent = await sendMessage(bot, { chat_id: chatId, text: "⏳ در حال دریافت workspace ها…", parse_mode: "HTML" });
    try {
      const rc = new RailClient(state.token, "");
      const wss = await rc.listWorkspaces();
      if (!wss.length) {
        await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خطا", "توکن معتبر است ولی هیچ workspace ای ندارد.", "❌"), parse_mode: "HTML" });
        return;
      }
      const { kb, cb } = pickerKeyboard(wss);
      await this.store.set(uid, { step: "pick_ws", ws_cb: cb });
      const body = NL + wss.map((w, i) => `  ${i + 1}. ${esc(w.name || "?")}`).join(NL);
      await editMessageText(bot, {
        chat_id: chatId,
        message_id: sent.message_id,
        text: card("انتخاب Workspace", body, "🏢", "یک workspace را انتخاب کن."),
        parse_mode: "HTML",
        reply_markup: inlineKbd(kb),
      });
    } catch (e: any) {
      await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خطا", "❌ " + esc(e?.message || "").slice(0, 200), "❌"), parse_mode: "HTML" });
    }
  }

  private async showProjects(uid: number, chatId: number, wsId: string): Promise<void> {
    const bot = this.env.BOT_TOKEN;
    const state = (await this.store.get(uid)) || {};
    const sent = await sendMessage(bot, { chat_id: chatId, text: "⏳ در حال دریافت پروژه‌ها…", parse_mode: "HTML" });
    try {
      const rc = new RailClient(state.token!, "");
      const projs = await rc.listProjects(wsId);
      if (!projs.length) {
        await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خالی", "این workspace پروژه‌ای ندارد.", "📭"), parse_mode: "HTML" });
        return;
      }
      const { kb, cb } = pickerKeyboard(projs);
      await this.store.set(uid, { step: "pick_proj", proj_cb: cb, ws_id: wsId });
      const body = NL + projs.map((p, i) => `  ${i + 1}. ${esc(p.name || "?")}`).join(NL);
      await editMessageText(bot, {
        chat_id: chatId,
        message_id: sent.message_id,
        text: card("انتخاب پروژه", body, "📦"),
        parse_mode: "HTML",
        reply_markup: inlineKbd(kb),
      });
    } catch (e: any) {
      await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خطا", "❌ " + esc(e?.message || "").slice(0, 200), "❌"), parse_mode: "HTML" });
    }
  }

  private async showServices(uid: number, chatId: number, projId: string): Promise<void> {
    const bot = this.env.BOT_TOKEN;
    const state = (await this.store.get(uid)) || {};
    const sent = await sendMessage(bot, { chat_id: chatId, text: "⏳ در حال دریافت سرویس‌ها…", parse_mode: "HTML" });
    try {
      const rc = new RailClient(state.token!, "");
      const envId = await rc.findEnvId(projId);
      if (!envId) {
        await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خطا", "environment پیدا نشد.", "❌"), parse_mode: "HTML" });
        return;
      }
      const services = await rc.listServices(projId);
      await this.store.set(uid, { step: "pick_svc", svc_cb: {}, env_id: envId, proj_id: projId });
      if (!services.length) {
        await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خالی", "این پروژه سرویسی ندارد.", "📭"), parse_mode: "HTML" });
        return;
      }
      const { kb, cb } = pickerKeyboard(services);
      await this.store.set(uid, { step: "pick_svc", svc_cb: cb, env_id: envId, proj_id: projId });
      const body = NL + services.map((s, i) => `  ${i + 1}. ${esc(s.name || "?")}`).join(NL);
      await editMessageText(bot, {
        chat_id: chatId,
        message_id: sent.message_id,
        text: card("انتخاب سرویس", body, "⚙️", "سرویسی را انتخاب کن که TCP proxy اش را چرخاند."),
        parse_mode: "HTML",
        reply_markup: inlineKbd(kb),
      });
    } catch (e: any) {
      await editMessageText(bot, { chat_id: chatId, message_id: sent.message_id, text: card("خطا", "❌ " + esc(e?.message || "").slice(0, 200), "❌"), parse_mode: "HTML" });
    }
  }

  // ── Callback router ──────────────────────────────────
  private async onCallback(cq: any): Promise<Response> {
    const bot = this.env.BOT_TOKEN;
    const uid: number = cq.from?.id || 0;
    const data: string = cq.data || "";
    const cid: number = cq.message?.chat?.id || cq.from?.id;
    const mid: number | undefined = cq.message?.message_id;
    await answerCallbackQuery(bot, cq.id); // ack first to remove spinner

    if (!allowed(uid, this.env)) {
      await answerCallbackQuery(bot, cq.id, { text: "⛔ دسترسی ندارید", show_alert: true });
      return new Response("denied");
    }

    const state = (await this.store.get(uid)) || {};

    // menu buttons
    if (data === "menu:setup") {
      await this.startSetup(uid, cid);
      return new Response("ok");
    }
    if (data === "menu:token") {
      await this.store.set(uid, { step: "await_token" });
      if (mid !== undefined) {
        await editMessageText(bot, {
          chat_id: cid,
          message_id: mid,
          text: card("توکن Railway", "🔑 توکن را بفرست." + NL + "(Railway → Settings → Tokens → New Token)", "🔑"),
          parse_mode: "HTML",
        });
      }
      return new Response("ok");
    }

    if (!state.token) {
      await answerCallbackQuery(bot, cq.id, { text: "توکن داری؟ /token", show_alert: true });
      return new Response("ok");
    }

    // Step: workspace pick -> project
    if (state.step === "pick_ws" && state.ws_cb && state.ws_cb[data]) {
      await this.showProjects(uid, cid, state.ws_cb[data]);
      return new Response("ok");
    }
    // Step: project pick -> service
    if (state.step === "pick_proj" && state.proj_cb && state.proj_cb[data]) {
      await this.showServices(uid, cid, state.proj_cb[data]);
      return new Response("ok");
    }
    // Step: service pick -> mode
    if (state.step === "pick_svc" && state.svc_cb && state.svc_cb[data]) {
      const svcId = state.svc_cb[data];
      let svcName = "";
      // try to get name (state doesn't hold names; we optimistically set it)
      const rc = new RailClient(state.token, "");
      let names: { id: string; name?: string }[] = [];
      try {
        if (state.proj_id) names = await rc.listServices(state.proj_id);
      } catch {}
      const found = names.find((n) => n.id === svcId);
      svcName = found?.name || svcId.slice(0, 8);
      await this.store.set(uid, { step: "pick_mode", svc_id: svcId, svc_name: svcName });
      if (mid !== undefined) {
        await editMessageText(bot, {
          chat_id: cid,
          message_id: mid,
          text: card("انتخاب حالت چرخش", `${esc(svcName)}` + NL + NL +
            "🎲 <b>رندم</b> — هر دامنه‌ای که وصل شود" + NL +
            "🔀 <b>دامنه‌های تأیید</b> — از لیست ۱۲تایی پیشنهادی", "🔄", "کدام؟"),
          parse_mode: "HTML",
          reply_markup: inlineKbd([
            [{ text: "🎲 رندم", callback_data: "mode:rnd:" + svcId }],
            [{ text: "🔀 دامنه‌های تأیید", callback_data: "mode:good:" + svcId }],
          ]),
        });
      }
      return new Response("ok");
    }

    // Step: rotate mode
    if (state.step === "pick_mode" && data.startsWith("mode:") && state.svc_id) {
      const mode = data.split(":")[1];
      const svcId = state.svc_id;
      const svcName = state.svc_name || svcId;
      const envId = state.env_id || "";
      const targets = mode === "good" ? normalizeDomains(DEFAULT_GOOD_DOMAINS) : new Set<string>();
      await this.runRotation(uid, cid, envId, svcName, svcId, targets, mode);
      return new Response("ok");
    }

    return new Response("ok");
  }

  // ── Rotation with live progress ──────────────────────
  // In Workers we cannot block the request for a long rotation. We schedule the
  // rotation to run in the background with ctx.waitUntil() and let the worker
  // push Telegram progress edits. The initial response returns immediately.
  // Long rotations may exceed the free-tier wall clock; /status-style polling or
  // raising the plan is needed for very long jobs. See README.
  private async runRotation(
    uid: number,
    chatId: number,
    envId: string,
    serviceName: string,
    serviceId: string,
    targets: Set<string>,
    mode: string
  ): Promise<void> {
    const bot = this.env.BOT_TOKEN;
    const state = (await this.store.get(uid)) || {};
    const label = targets.size ? "🔀 دامنه‌های تأیید" : "🎲 رندم";
    const sent = await sendMessage(bot, {
      chat_id: chatId,
      text: card("چرخش TCP Proxy", `${esc(serviceName)}` + NL + label + NL + "⏳ در حال شروع…", "🔄"),
      parse_mode: "HTML",
    });
    const mid = sent.message_id;
    const started = Date.now();
    const port = Number(this.env.PORT || 443);
    const rc = new RailClient(state.token!, "", port);

    const cancelled = { kill: false };
    interface P { lines: string[]; res: [string, number] | null; err?: string; done: boolean; }
    const prog: P = { lines: [], res: null, done: false };

    const backgroundJob = rc
      .rotate(
        serviceId,
        targets,
        envId,
        Number(this.env.MAX_TRIES || 30),
        Number(this.env.COOLDOWN || 8) * 1000,
        (l) => { prog.lines.push(l); },
        () => cancelled.kill
      )
      .then((res) => {
        prog.res = res;
        prog.done = true;
      })
      .catch((e) => {
        prog.err = e?.message || "خطا";
        prog.done = true;
      });

    // Live progress: loop editing the message until done. Runs inside waitUntil.
    const keepAlive = (async () => {
      while (!prog.done) {
        await sleep(4000);
        const tail = prog.lines.slice(-4).join(NL) || "—";
        const body = `${esc(serviceName)}` + NL + label + NL +
          `⏱ ${Math.round((Date.now() - started) / 1000)} ثانیه` + NL + NL +
          `<pre>${esc(tail)}</pre>`;
        try {
          await editMessageText(bot, {
            chat_id: chatId,
            message_id: mid,
            text: card("چرخش TCP Proxy", body, "🔄"),
            parse_mode: "HTML",
            reply_markup: inlineKbd([[{ text: "🛑 توقف", callback_data: "rot_cancel" }]]),
          });
        } catch {}
      }
      // Final edit
      const res = prog.res;
      try {
        if (res) {
          await editMessageText(bot, {
            chat_id: chatId,
            message_id: mid,
            text: card("✅ چرخش موفق", `🔀 <b>${esc(serviceName)}</b>` + NL + `<code>${esc(res[0])}:${res[1]}</code>`, "✅"),
            parse_mode: "HTML",
          });
        } else {
          await editMessageText(bot, {
            chat_id: chatId,
            message_id: mid,
            text: card("چرخش ناموفق/متوقف", `⏹ <b>${esc(serviceName)}</b> ${prog.err ? "خطا: " + esc(prog.err.slice(0, 120)) : "به هدف نرسید."}` + NL + NL + "می‌توانی دوباره <b>🚀 شروع Setup</b>.", "⏹"),
            parse_mode: "HTML",
          });
        }
      } catch {}
      await this.store.set(uid, { step: undefined, token: state.token });
    })();

    this.env.waitUntil(Promise.all([backgroundJob, keepAlive]));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function makeBot(env: BotEnv, store: KVStore): Bot {
  return new Bot(env, store);
}