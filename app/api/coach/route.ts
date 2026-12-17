import { timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(data: object, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
function settings(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (!loopback.test(host)) return;
  if (req.method === "POST") {
    const origin = req.headers.get("origin");
    if (origin !== "http://" + host && origin !== "https://" + host) return;
  }
  const model = process.env.TANKS_COACH_MODEL?.trim();
  const key = process.env.TANKS_COACH_API_KEY?.trim();
  const token = process.env.TANKS_COACH_TOKEN?.trim();
  const base = process.env.TANKS_COACH_BASE_URL?.trim();
  if (!model || model.length > 200 || !key || !token || !/^[!-~]{24,256}$/.test(token) ||
      key === token || model === key || model === token || !base || !URL.canParse(base)) return;
  const url = new URL(base);
  if (url.username || url.password || url.search || url.hash) return;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback.test(url.host))) return;
  url.pathname = url.pathname.replace(/\/+$/, "") + "/chat/completions";
  return { model, key, token, url };
}

// Host and Origin guard against accidental use from a public deployment.
// Always require a separate local secret, even behind a proxy that rewrites Host.
export function GET(req: Request) {
  return reply({ model: settings(req)?.model ?? null });
}

async function readJSON(source: Request | Response, limit: number) {
  const reader = source.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const parts = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new RangeError();
    }
    parts.push(value);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

let active = false;
export async function POST(req: Request) {
  const config = settings(req);
  const auth = Buffer.from(req.headers.get("x-coach-token") ?? "");
  if (!config || auth.length !== config.token.length || !timingSafeEqual(auth, Buffer.from(config.token)))
    return reply({ error: "Local coach unavailable or token incorrect" }, 403);
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return reply({ error: "Expected JSON" }, 415);

  let prompt: string;
  try {
    const body = await readJSON(req, 32 * 1024);
    if (body?.model !== config.model || Object.keys(body).length !== 2 ||
        typeof body.prompt !== "string" || !body.prompt.trim() || Buffer.byteLength(body.prompt) > 12288)
      return reply({ error: "Invalid model or prompt" }, 400);
    prompt = body.prompt;
  } catch (error) {
    return reply({ error: "Invalid request body" }, error instanceof RangeError ? 413 : 400);
  }

  if (active) return reply({ error: "Coach is busy" }, 429);
  active = true;
  const timeout = AbortSignal.timeout(90_000);
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.key },
      body: JSON.stringify({ model: config.model, messages: [{ role: "user", content: prompt }], max_tokens: 4096 }),
      signal: AbortSignal.any([req.signal, timeout]),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return reply({ error: "Model request failed" }, 502);
    }
    const result = await readJSON(response, 256 * 1024);
    const text = result?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim() || result.choices[0].finish_reason === "length")
      return reply({ error: "Incomplete model response" }, 502);
    return reply({ text });
  } catch {
    return reply({ error: "Model request failed" }, timeout.aborted ? 504 : 502);
  } finally {
    active = false;
  }
}
