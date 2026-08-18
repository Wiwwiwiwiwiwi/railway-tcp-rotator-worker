// Telegram REST helper for the Worker.
// All HTTP calls hit api.telegram.org — pure fetch, no SDK needed (keeps bundle tiny).

export interface TgInlineButton {
  text: string;
  callback_data: string;
}

export interface TgInlineKeyboard {
  inline_keyboard: TgInlineButton[][];
}

export interface TgKeyboardButton {
  text: string;
}

export interface TgReplyKeyboard {
  keyboard: TgKeyboardButton[][];
  resize_keyboard?: boolean;
}

export interface TgSendArgs {
  chat_id: number | string;
  text: string;
  parse_mode?: "HTML";
  reply_markup?: TgInlineKeyboard | TgReplyKeyboard;
}

export interface TgEditArgs {
  chat_id: number | string;
  message_id: number;
  text: string;
  parse_mode?: "HTML";
  reply_markup?: TgInlineKeyboard;
}

export interface TgMsg extends TgSendArgs {
  message_id: number;
  from?: { id: number; first_name?: string };
}

function apiUrl(method: string, token: string): string {
  return `https://api.telegram.org/bot${token}/${method}`;
}

async function call(token: string, method: string, payload: object): Promise<any> {
  const res = await fetch(apiUrl(method, token), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) {
    throw new Error(`Telegram ${method}: ${body?.description || res.status}`);
  }
  return body.result;
}

/** Send a plain text / html message. Returns the sent message. */
export async function sendMessage(bot: string, args: TgSendArgs): Promise<TgMsg> {
  const result = await call(bot, "sendMessage", args);
  return result as TgMsg;
}

/** Edit an existing message (used for live rotation progress + guided flow updates). */
export async function editMessageText(bot: string, args: TgEditArgs): Promise<TgMsg> {
  const result = await call(bot, "editMessageText", args);
  return result as TgMsg;
}

/** Answer an inline-button press (stops the loading spinner / shows alert). */
export async function answerCallbackQuery(
  bot: string,
  cbId: string,
  opts: { text?: string; show_alert?: boolean } = {}
): Promise<void> {
  await call(bot, "answerCallbackQuery", {
    callback_query_id: cbId,
    ...(opts.text ? { text: opts.text } : {}),
    ...(opts.show_alert ? { show_alert: true } : {}),
  });
}

/** Set the webhook so Telegram delivers updates to this worker. */
export async function setWebhook(
  bot: string,
  url: string,
  opts: { secret_token?: string; drop_pending?: boolean } = {}
): Promise<void> {
  await call(bot, "setWebhook", {
    url,
    ...(opts.secret_token ? { secret_token: opts.secret_token } : {}),
    ...(opts.drop_pending ? { drop_pending: true } : {}),
  });
}

export function inlineKbd(rows: TgInlineButton[][]): TgInlineKeyboard {
  return { inline_keyboard: rows };
}

/** HTML-escape untrusted user data before placing in messages. */
export function esc(s: any): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}