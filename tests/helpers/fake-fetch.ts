export interface FakeReply {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface FakeCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

/** Fake fetch that records requests (headers lower-cased, JSON body parsed) and answers from a handler. */
export function fakeFetch(handler: (url: string, call: FakeCall) => FakeReply) {
  const calls: FakeCall[] = [];
  const fn = (async (url: string | URL, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    let body: unknown;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: FakeCall = { url: String(url), method: init.method ?? "GET", headers, body };
    calls.push(call);
    const r = handler(String(url), call);
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fn, calls };
}
