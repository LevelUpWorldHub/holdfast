import { DemoBackend } from "./demo";
import { Refusal, type Backend, type ChaosAction, type CommitReq } from "./types";

class LiveBackend implements Backend {
  mode = "live" as const;
  constructor(private base: string) {}
  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const r = await fetch(this.base + path, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
    const body = await r.json();
    if (!r.ok) throw new Refusal(body.code ?? "HTTP_" + r.status, body.message ?? JSON.stringify(body.detail ?? body), body);
    return body as T;
  }
  tags() { return this.req<import("./types").TagSpec[]>("/api/tags"); }
  status() { return this.req<import("./types").Status>("/api/status"); }
  preview(operator: string, tag: string, steps: number) { return this.req<import("./types").PreviewRes>("/api/preview", { method: "POST", body: JSON.stringify({ operator, tag, steps }) }); }
  commit(r: CommitReq) { return this.req<import("./types").CommitRes>("/api/commit", { method: "POST", body: JSON.stringify(r) }); }
  approve(id: string, approver: string, hold_ms: number) { return this.req<import("./types").CommitRes>(`/api/approvals/${id}/approve`, { method: "POST", body: JSON.stringify({ approver, hold_ms }) }); }
  audit() { return this.req<import("./types").Receipt[]>("/api/audit?limit=50"); }
  verify() { return this.req<import("./types").VerifyRes>("/api/audit/verify"); }
  async chaos(action: ChaosAction, group?: string) { await this.req("/api/chaos", { method: "POST", body: JSON.stringify({ action, group }) }); }
  async r4Attempt(operator: string, tag: string) { await this.req("/api/preview", { method: "POST", body: JSON.stringify({ operator, tag, steps: 1 }) }); }
}

/** Live gateway when NEXT_PUBLIC_GATEWAY_URL answers /api/health, otherwise the offline demo twin. */
export async function connect(): Promise<Backend> {
  const url = process.env.NEXT_PUBLIC_GATEWAY_URL;
  if (url) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 1500);
      const r = await fetch(url + "/api/health", { signal: ctl.signal, cache: "no-store" });
      clearTimeout(t);
      if (r.ok) return new LiveBackend(url);
    } catch { /* fall through to demo */ }
  }
  return new DemoBackend();
}
