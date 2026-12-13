import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const workerSource = readFileSync(resolve(process.cwd(), "client/public/sw.js"), "utf8");
const ORIGIN = "https://ramaverse.example";

function harness(cacheControl = "public, max-age=60", cachedValue?: string) {
  const listeners: Record<string, (event: any) => void> = {};
  const cachePut = vi.fn(async (_request: Request, _response: Response) => undefined);
  const entryDelete = vi.fn(async (_request: Request) => true);
  const cacheOpen = vi.fn(async (_name: string) => ({ put: cachePut, delete: entryDelete }));
  const cacheDelete = vi.fn(async (_name: string) => true);
  const cacheKeys = vi.fn(async () => [
    "ramaverse-cache-v6", "ramaverse-cache-v7", "unrelated-app-cache",
  ]);
  const cacheMatch = vi.fn(async (_request: Request | string) => cachedValue === undefined ? undefined : new Response(cachedValue));
  const networkFetch = vi.fn(async (_request: Request) =>
    new Response("SAFE_TEST_RESPONSE", { status: 200, headers: { "Cache-Control": cacheControl } }),
  );

  runInNewContext(workerSource, {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (name: string, listener: (event: any) => void) => { listeners[name] = listener; },
      skipWaiting: () => undefined,
      clients: { claim: () => undefined },
    },
    caches: { open: cacheOpen, match: cacheMatch, keys: cacheKeys, delete: cacheDelete },
    fetch: networkFetch,
    URL,
  });

  async function fetchRequest(request: Request) {
    let response: Promise<Response> | undefined;
    const background: Promise<unknown>[] = [];
    listeners.fetch({
      request,
      respondWith: (value: Promise<Response>) => { response = value; },
      waitUntil: (value: Promise<unknown>) => { background.push(value); },
    });
    expect(response).toBeDefined();
    const received = await response!;
    await Promise.all(background);
    return received;
  }

  async function activate() {
    const tasks: Promise<unknown>[] = [];
    listeners.activate({ waitUntil: (value: Promise<unknown>) => tasks.push(value) });
    await Promise.all(tasks);
  }

  return { fetchRequest, activate, cachePut, entryDelete, cacheMatch, cacheOpen, cacheDelete, networkFetch };
}

describe("service worker response cache-control safety", () => {
  it.each(["no-store", "private, max-age=120", "no-cache, max-age=0", "PUBLIC, NO-STORE"])(
    "never writes responses with Cache-Control: %s",
    async (policy) => {
      const worker = harness(policy);
      const response = await worker.fetchRequest(new Request(ORIGIN + "/assets/sensitive-test.json"));
      expect(response.status).toBe(200);
      expect(worker.networkFetch).toHaveBeenCalledOnce();
      expect(worker.cachePut).not.toHaveBeenCalled();
    },
  );

  it("returns current private server content instead of a previously cached public asset", async () => {
    const worker = harness("private, no-store", "STALE_PUBLIC_DATA");
    const response = await worker.fetchRequest(new Request(ORIGIN + "/assets/account-data.json"));
    expect(await response.text()).toBe("SAFE_TEST_RESPONSE");
    expect(worker.cacheMatch).not.toHaveBeenCalled();
    expect(worker.entryDelete).toHaveBeenCalledOnce();
    expect(worker.cachePut).not.toHaveBeenCalled();
  });

  it("evicts an old cache entry when a formerly public asset becomes no-store", async () => {
    const worker = harness("no-store", "OLD_PUBLIC_COPY");
    await worker.fetchRequest(new Request(ORIGIN + "/assets/changed.json"));
    expect(worker.entryDelete).toHaveBeenCalledOnce();
    expect(worker.cachePut).not.toHaveBeenCalled();
  });

  it("still stores ordinary public assets needed for offline use", async () => {
    const worker = harness();
    const response = await worker.fetchRequest(new Request(ORIGIN + "/assets/app-test.js"));
    expect(response.status).toBe(200);
    expect(worker.cachePut).toHaveBeenCalledOnce();
  });

  it("bypasses the worker cache entirely for authorized requests", async () => {
    const worker = harness();
    const request = new Request(ORIGIN + "/assets/account-context.json", {
      headers: { Authorization: "Bearer synthetic-test-only" },
    });
    const response = await worker.fetchRequest(request);
    expect(response.status).toBe(200);
    expect(worker.networkFetch).toHaveBeenCalledOnce();
    expect(worker.cacheOpen).not.toHaveBeenCalled();
  });

  it("purges previous RamaVerse caches on activation without deleting foreign caches", async () => {
    const worker = harness();
    await worker.activate();
    expect(worker.cacheDelete).toHaveBeenCalledOnce();
    expect(worker.cacheDelete).toHaveBeenCalledWith("ramaverse-cache-v6");
    expect(worker.cacheDelete).not.toHaveBeenCalledWith("unrelated-app-cache");
    expect(worker.cacheDelete).not.toHaveBeenCalledWith("ramaverse-cache-v7");
  });
});
