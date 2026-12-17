import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { GET, POST } from "../app/api/coach/route.ts";

const origin = "http://127.0.0.1:3000";
const secret = () => randomBytes(24).toString("hex");
const env = {
  TANKS_COACH_BASE_URL: "https://coach.example/v1/",
  TANKS_COACH_MODEL: "test-model",
  TANKS_COACH_API_KEY: secret(),
  TANKS_COACH_TOKEN: secret(),
};
const body = { prompt: "Review this round", model: env.TANKS_COACH_MODEL };

function request(data = body, headers = {}) {
  return new Request(origin + "/api/coach", {
    method: "POST",
    headers: {
      Host: "127.0.0.1:3000",
      Origin: origin,
      "Content-Type": "application/json",
      "X-Coach-Token": env.TANKS_COACH_TOKEN,
      ...headers,
    },
    body: JSON.stringify(data),
  });
}

function setup(t, responder = () => { throw new Error("Unexpected call"); }) {
  const old = new Map(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, value] of old) {
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    }
  });
  return t.mock.method(globalThis, "fetch", responder);
}

test("local coach requires explicit configuration and a distinct unlock token", async t => {
  const fetch = setup(t);
  const url = origin + "/api/coach";
  const status = host => GET(new Request(url, { headers: { Host: host } })).json();
  assert.deepEqual(await status("localhost:3000"), { model: body.model });
  assert.deepEqual(await status("public.example"), { model: null });
  for (const [key, value] of [
    ["TANKS_COACH_BASE_URL", "http://coach.example/v1"],
    ["TANKS_COACH_API_KEY", ""],
    ["TANKS_COACH_TOKEN", env.TANKS_COACH_API_KEY],
    ["TANKS_COACH_TOKEN", "short"],
    ["TANKS_COACH_MODEL", ""],
  ]) {
    process.env[key] = value;
    assert.deepEqual(await status("127.0.0.1:3000"), { model: null });
    assert.equal((await POST(request())).status, 403);
    process.env[key] = env[key];
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("cross-origin, invalid, oversized and provider override requests never reach the model", async t => {
  const fetch = setup(t);
  for (const headers of [
    { Origin: "http://localhost:3000" },
    { Host: "public.example", Origin: "https://public.example" },
    { "X-Coach-Token": "" },
    { "X-Coach-Token": secret() },
  ]) assert.equal((await POST(request(body, headers))).status, 403);
  assert.equal((await POST(request(body, { "Content-Type": "text/plain" }))).status, 415);
  for (const data of [
    { ...body, model: "other" }, { ...body, url: "https://other.example/" },
    { ...body, prompt: "" }, { ...body, prompt: "车".repeat(4097) },
  ]) assert.equal((await POST(request(data))).status, 400);
  assert.equal((await POST(request({ ...body, prompt: "q".repeat(33000) }))).status, 413);
  assert.equal(fetch.mock.callCount(), 0);
});

test("coach sends only the selected model and prompt, exposes only its answer", async t => {
  const fetch = setup(t, async () => Response.json({
    choices: [{ message: { content: "answer" }, finish_reason: "stop" }], trace: "hidden",
  }));
  const response = await POST(request());
  assert.deepEqual(await response.json(), { text: "answer" });
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), "https://coach.example/v1/chat/completions");
  assert.equal(init.headers.Authorization, "Bearer " + env.TANKS_COACH_API_KEY);
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert(!JSON.stringify(init).includes(env.TANKS_COACH_TOKEN));
  assert.deepEqual(JSON.parse(init.body), {
    model: body.model, messages: [{ role: "user", content: body.prompt }], max_tokens: 4096,
  });
});

test("provider errors are private, truncated completions fail and requests cannot overlap", async t => {
  const fetch = setup(t, async () => Response.json({ error: env.TANKS_COACH_API_KEY }, { status: 500 }));
  const failed = await POST(request());
  assert.equal(failed.status, 502);
  assert(!(await failed.text()).includes(env.TANKS_COACH_API_KEY));
  let finish;
  let started;
  const pending = new Promise(resolve => { started = resolve; });
  fetch.mock.mockImplementation(() => new Promise(resolve => {
    finish = resolve;
    started();
  }));
  const running = POST(request());
  await pending;
  assert.equal((await POST(request())).status, 429);
  finish(Response.json({ choices: [{ message: { content: "partial" }, finish_reason: "length" }] }));
  assert.equal((await running).status, 502);
  assert.equal(fetch.mock.callCount(), 2);
});
