// KV-backed per-user store for flow state + optional encrypted tokens.
// Cloudflare Workers KV is eventually-consistent but fine for a personal bot.

export interface UserState {
  step?: "await_token" | "pick_ws" | "pick_proj" | "pick_env" | "pick_svc" | "pick_mode";
  token?: string;          // Railway token (may be __enc__:... if encrypted)
  ws_id?: string;
  proj_id?: string;
  env_id?: string;
  svc_id?: string;
  svc_name?: string;
  // short-key -> full id maps for the picker steps
  ws_cb?: Record<string, string>;
  proj_cb?: Record<string, string>;
  svc_cb?: Record<string, string>;
  updated_at?: number;
}

const PREFIX = "u:";

export class KVStore {
  constructor(private kv: KVNamespace, private secret = "") {}

  private key(uid: number | string): string {
    return PREFIX + uid;
  }

  private enc(value: string): string {
    if (!this.secret) return value;
    // Simple XOR obfuscation (NOT cryptographically strong) so tokens aren't
    // plaintext at rest. For real security pair this with a proper secret manager.
    const xored = this.xor(value);
    return "__enc__:" + btoa(xored);
  }

  private dec(value: string): string {
    if (!value.startsWith("__enc__:") || !this.secret) return value;
    try {
      return this.xor(atob(value.slice(8)));
    } catch {
      return value;
    }
  }

  // XOR "cipher" — NOT cryptographically strong; use a secret + note.
  // Provide a stable obfuscation so tokens aren't plaintext at rest in KV.
  private xor(s: string): string {
    const key = this.secret;
    let out = "";
    for (let i = 0; i < s.length; i++) {
      out += String.fromCharCode(s.charCodeAt(i) ^ key.charCodeAt(i % key.length));
    }
    return out;
  }

  async get(uid: number | string): Promise<UserState | null> {
    try {
      const raw = await this.kv.get(this.key(uid));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as UserState;
      if (parsed.token) parsed.token = this.dec(parsed.token);
      return parsed;
    } catch {
      return null;
    }
  }

  async set(uid: number | string, state: Partial<UserState>): Promise<void> {
    const prev = (globalThis as any).__stateCache?.[this.key(uid)] as UserState | undefined;
    const merged: UserState = {
      ...(prev || {}),
      ...state,
      updated_at: Date.now(),
    };
    const toStore = { ...merged };
    if (toStore.token) toStore.token = this.enc(toStore.token);
    await this.kv.put(this.key(uid), JSON.stringify(toStore));
    await this.maybeCache(uid, merged);
  }

  async clear(uid: number | string): Promise<void> {
    await this.kv.delete(this.key(uid));
  }

  private async maybeCache(uid: number | string, s: UserState) {
    // lightweight in-memory cache to make multi-step writes within one request cheap
    const g = globalThis as any;
    if (!g.__stateCache) g.__stateCache = {};
    g.__stateCache[this.key(uid)] = s;
  }
}

/** Escape/rescue helper to keep KV reads consistent without extra deps. */
export function now(): number {
  return Date.now();
}