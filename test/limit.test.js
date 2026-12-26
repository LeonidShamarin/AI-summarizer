import assert from "node:assert/strict";
import { test } from "node:test";

process.env.SUMMARIES_PER_HOUR = "2";
process.env.GROQ_API_KEY = "test-key";
const { default: handler, createLimiter } = await import("../api/summarize.js");

test("limits one address per hour, everyone per day, and forgets old hits", () => {
  let t = 0;
  const limit = createLimiter({ perHour: 2, perDay: 4, now: () => t });
  assert.deepEqual([limit("a"), limit("a"), limit("a")], [null, null, "hour"]);
  assert.equal(limit("b"), null);
  t = 3_600_001;
  assert.equal(limit("a"), null);
  assert.equal(limit("c"), "day");
  t = 25 * 3_600_000 + 1;
  assert.equal(limit("c"), null);
});

test("the third request from one address never reaches the model", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).startsWith("https://r.jina.ai/")) return new Response("text ".repeat(100));
    calls += 1;
    return Response.json({ choices: [{ message: { content: "A summary." } }] });
  });
  const send = async (url, ip) => {
    const out = {};
    const res = {
      status(code) { out.status = code; return this; },
      json(body) { out.body = body; return this; },
    };
    await handler({ method: "POST", headers: { "x-real-ip": ip }, body: { url } }, res);
    return out;
  };
  assert.equal((await send("not a url", "1.1.1.1")).status, 400);
  assert.equal((await send("https://example.com", "1.1.1.1")).body.summary, "A summary.");
  assert.equal((await send("https://example.com", "1.1.1.1")).status, 200);
  const third = await send("https://example.com", "1.1.1.1");
  assert.equal(third.status, 429);
  assert.match(third.body.error, /hourly limit/);
  assert.equal(calls, 2);
  assert.equal((await send("https://example.com", "2.2.2.2")).status, 200);
});
