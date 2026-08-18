// Railway GraphQL v2 client for the Worker.
// Mirrors the Python railway_client but pure fetch (no sockets).

export const RAILWAY_URL = "https://backboard.railway.com/graphql/v2";
export const DEFAULT_GOOD_DOMAINS =
  "monorail,nozomi,turntable,trolley,reseau,autorack,metro,hopper,kodama,interchange,switchyard,junction";

export interface WsNode {
  id: string;
  name?: string;
}
export interface ProjNode {
  id: string;
  name?: string;
}
export interface SvcNode {
  id: string;
  name?: string;
}
export interface ProxyItem {
  id?: string;
  domain?: string;
  proxyPort?: number;
  applicationPort?: number;
  syncStatus?: string;
}

export function normalizeDomains(raw: string): Set<string> {
  const out = new Set<string>();
  for (let d of (raw || "").split(",")) {
    d = d.trim().replace(/\.+$/, "");
    if (!d) continue;
    if (!/\.proxy\.rlwy\.net$/.test(d)) d = d + ".proxy.rlwy.net";
    out.add(d);
  }
  return out;
}

export class RailClient {
  constructor(
    private token: string,
    private envId: string,
    private port = 443,
    private timeoutMs = 30000
  ) {}

  private async gql(query: string, variables?: Record<string, unknown>): Promise<any> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(RAILWAY_URL, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + this.token,
          "Content-Type": "application/json",
          "User-Agent": "railway-cli/5.30.4",
          Accept: "*/*",
        },
        body: JSON.stringify({ query, variables: variables || {} }),
        signal: ctrl.signal,
      });
      const body: any = await res.json();
      if (!body || !("data" in body)) {
        throw new Error("Railway API error: " + JSON.stringify(body).slice(0, 300));
      }
      return body.data;
    } finally {
      clearTimeout(t);
    }
  }

  // ── Discovery ────────────────────────────────────────
  async listWorkspaces(): Promise<WsNode[]> {
    const d = await this.gql("{ me { workspaces { id name } } }");
    return d?.me?.workspaces || [];
  }

  async listProjects(workspaceId: string): Promise<ProjNode[]> {
    const d = await this.gql(
      "query($wid: String!){ projects(workspaceId: $wid) { edges { node { id name } } } }",
      { wid: workspaceId }
    );
    return (d?.projects?.edges || []).map((e: any) => e.node);
  }

  async listEnvironments(projectId: string): Promise<{ id: string; name?: string }[]> {
    const d = await this.gql(
      "query($pid: String!){ environments(projectId: $pid) { edges { node { id name } } } }",
      { pid: projectId }
    );
    return (d?.environments?.edges || []).map((e: any) => e.node);
  }

  async findEnvId(projectId: string): Promise<string | null> {
    const envs = await this.listEnvironments(projectId);
    for (const e of envs) if ((e.name || "").toLowerCase() === "production") return e.id;
    return envs[0]?.id || null;
  }

  async listServices(projectId: string): Promise<SvcNode[]> {
    const d = await this.gql(
      "query($id: String!){ project(id: $id) { services { edges { node { id name } } } } }",
      { id: projectId }
    );
    return d?.project?.services?.edges?.map((e: any) => e.node) || [];
  }

  // ── Proxies ──────────────────────────────────────────
  async listProxies(serviceId: string, envId?: string): Promise<ProxyItem[]> {
    const e = envId || this.envId;
    const d = await this.gql(
      "query($e: String!, $s: String!){ tcpProxies(environmentId: $e, serviceId: $s) { id domain proxyPort applicationPort syncStatus } }",
      { e, s: serviceId }
    );
    return d?.tcpProxies || [];
  }

  async createProxy(serviceId: string, envId?: string): Promise<ProxyItem> {
    const e = envId || this.envId;
    const d = await this.gql(
      "mutation($input: TCPProxyCreateInput!){ tcpProxyCreate(input: $input) { id domain proxyPort applicationPort syncStatus } }",
      { input: { applicationPort: this.port, environmentId: e, serviceId } }
    );
    return d?.tcpProxyCreate || {};
  }

  async deleteProxy(proxyId: string): Promise<boolean> {
    const d = await this.gql("mutation($id: String!){ tcpProxyDelete(id: $id) }", { id: proxyId });
    return !!d?.tcpProxyDelete;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Workers has no raw TCP sockets; use fetch to a dummy path as a connectivity heuristic.
  async testDomain(domain: string, port: number): Promise<boolean> {
    const url = `https://${domain}:${port}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, redirect: "manual" });
      return res.type !== "error";
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  }

  // ── Rotation ─────────────────────────────────────────
  /**
   * Rotate a service's TCP proxy until reaching a target domain (or first OK if no targets).
   * `tick(log)` is called with progress; `cancelled()` returns true to abort.
   * Returns [domain, port] on success.
   */
  async rotate(
    serviceId: string,
    targets: Set<string>,
    envId: string,
    maxTries = 30,
    cooldownMs = 8000,
    tick?: (line: string) => void,
    cancelled?: () => boolean
  ): Promise<[string, number] | null> {
    const log = (m: string) => tick?.(m);
    const seen = new Set<string>();
    for (let attempt = 1; attempt <= maxTries; attempt++) {
      if (cancelled && cancelled()) {
        log("CANCELLED: توسط کاربر متوقف شد");
        return null;
      }
      // ۱) حذف پروکسی‌های غیرهدف
      const proxies = await this.listProxies(serviceId, envId);
      for (const p of proxies) {
        const dom = (p.domain || "").replace(/\.$/, "");
        if (!targets.has(dom) && p.syncStatus !== "DELETED" && p.syncStatus !== "DELETING") {
          log(`  [${attempt}] حذف ${(p.id || "").slice(0, 8)} (${dom}:${p.proxyPort})`);
          try {
            await this.deleteProxy(p.id!);
          } catch (e: any) {
            log(`  [${attempt}] حذف ناموفق: ${e.message}`);
          }
        }
      }
      await this.sleep(Math.max(cooldownMs - 2000, 3000));

      // ۲) ساخت جدید
      const created = await this.createProxy(serviceId, envId);
      if (!created || !created.id) {
        log(`  [${attempt}] ساخت ناموفق، تکرار...`);
        await this.sleep(cooldownMs);
        continue;
      }
      let domain = (created.domain || "?").replace(/\.$/, "");
      seen.add(domain);
      log(`  [${attempt}] ساخت -> ${domain}:${created.proxyPort}`);
      const port = created.proxyPort || this.port;

      let hit = false;
      if (targets.size) {
        hit = targets.has(domain);
      } else {
        const ok = await this.testDomain(domain, port);
        log(`  [${attempt}] تست اتصال ${domain}:${port} -> ${ok ? "OK ✓" : "FAIL ✗"}`);
        hit = ok;
      }
      if (hit) {
        log(`*** HIT: ${serviceId} -> ${domain}:${port} ***`);
        return [domain, port];
      }
      await this.sleep(cooldownMs);
    }
    log(`✗ ${serviceId}: بعد از ${maxTries} تلاش به هدف نرسید. دیده‌شده‌ها: ${[...seen].slice(0, 10).join(", ")}`);
    return null;
  }
}