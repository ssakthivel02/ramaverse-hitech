import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const script = readFileSync(resolve(process.cwd(), "client/public/sw.js"), "utf8");
const shell = ["/", "/index.html", "/manifest.json", "/favicon.svg", "/robots.txt", "/sitemap.xml", "/offline-reset.html"];

type Reply = { status?: number; cacheControl?: string; body?: string; reject?: boolean };
function installHarness(overrides: Record<string, Reply> = {}) {
  const handlers: Record<string, (event: any) => void> = {};
  const entries = new Map<string, string>();
  const fetches: string[] = [];
  const skipWaiting = vi.fn();
  const put = vi.fn(async (request: string, response: Response) => {
    entries.set(request, await response.text());
  });
  runInNewContext(script, {
    URL,
    self: {
      addEventListener: (name: string, callback: (event: any) => void) => { handlers[name] = callback; },
      location: { origin: "https://ramaverse.test" },
      skipWaiting,
    },
    caches: { open: async () => ({ put }) },
    fetch: async (url: string, options: { cache?: string }) => {
      expect(options.cache).toBe("reload");
      fetches.push(url);
      const reply = overrides[url] ?? {};
      if (reply.reject) throw new Error("Injected shell network failure");
      return new Response(reply.body ?? "SHELL:" + url, {
        status: reply.status ?? 200,
        headers: { "Cache-Control": reply.cacheControl ?? "public, max-age=60" },
      });
    },
  });
  const install = async () => {
    let completion: Promise<unknown> | undefined;
    handlers.install({ waitUntil: (promise: Promise<unknown>) => { completion = promise; } });
    expect(completion).toBeDefined();
    await completion!;
  };
  return { install, entries, fetches, put, skipWaiting };
}

describe("PWA installation precache publication policy", () => {
  it("preloads only permitted public shell resources and activates after completion", async () => {
    const env = installHarness();
    await env.install();
    expect(env.fetches).toEqual(shell);
    expect(Array.from(env.entries.keys())).toEqual(shell);
    expect(env.skipWaiting).toHaveBeenCalledOnce();
  });

  it.each(["private", "no-store", "NO-CACHE, max-age=0"])(
    "omits root HTML when Cache-Control is %s and keeps recovery available",
    async (policy) => {
      const env = installHarness({ "/": { cacheControl: policy } });
      await env.install();
      expect(env.entries.has("/")).toBe(false);
      expect(env.entries.has("/offline-reset.html")).toBe(true);
      expect(env.skipWaiting).toHaveBeenCalledOnce();
    },
  );

  it("omits mixed private, no-store and unsuccessful optional shell responses", async () => {
    const env = installHarness({
      "/": { cacheControl: "private" },
      "/manifest.json": { cacheControl: "no-store" },
      "/favicon.svg": { status: 503 },
    });
    await env.install();
    expect(Array.from(env.entries.keys())).toEqual(shell.filter(x => !["/", "/manifest.json", "/favicon.svg"].includes(x)));
  });

  it.each(["private", "no-store"])(
    "refuses installation when the recovery page is %s",
    async (policy) => {
      const env = installHarness({ "/offline-reset.html": { cacheControl: policy } });
      await expect(env.install()).rejects.toThrow("Offline recovery page cannot be cached");
      expect(env.entries.has("/offline-reset.html")).toBe(false);
      expect(env.skipWaiting).not.toHaveBeenCalled();
    },
  );

  it("skips failed optional shell requests while retaining public recovery", async () => {
    const env = installHarness({ "/": { reject: true }, "/favicon.svg": { reject: true } });
    await env.install();
    expect(env.entries.has("/")).toBe(false);
    expect(env.entries.has("/favicon.svg")).toBe(false);
    expect(env.entries.has("/offline-reset.html")).toBe(true);
    expect(env.skipWaiting).toHaveBeenCalledOnce();
  });

  it("refuses installation when mandatory recovery fetch rejects", async () => {
    const env = installHarness({ "/offline-reset.html": { reject: true } });
    await expect(env.install()).rejects.toThrow("Offline recovery page could not be fetched");
    expect(env.skipWaiting).not.toHaveBeenCalled();
  });

  it("refuses installation when the recovery page returns a failed status", async () => {
    const env = installHarness({ "/offline-reset.html": { status: 503 } });
    await expect(env.install()).rejects.toThrow("Offline recovery page cannot be cached");
    expect(env.skipWaiting).not.toHaveBeenCalled();
  });
});
