type Challenge = { tankId: string; version: number; onRetry?: () => void };
type Attempt = { match: string; id: string; expires: number };
const retryStorage = "tokrace.tanks.pendingChallenge";
const pending = new Map<string, Attempt>();

function saveAttempts() {
  try {
    if (pending.size) sessionStorage.setItem(retryStorage, JSON.stringify([...pending.values()]));
    else sessionStorage.removeItem(retryStorage);
  } catch {}
}

// A response may be lost after the server has already recorded the result.
// A retry of the same lineup in this tab must retrieve that exact match.
function challengeAttempt(player: Challenge | undefined, body: string) {
  const match = JSON.stringify([player?.tankId, player?.version, body]);
  if (player && !pending.size) {
    try {
      const saved: Attempt[] = JSON.parse(sessionStorage.getItem(retryStorage) || "[]");
      for (const item of saved) {
        if (typeof item?.match === "string" && /^[a-f0-9-]{32,36}$/.test(item.id))
          pending.set(item.match, item);
      }
    } catch {}
  }
  for (const [k, item] of pending) if (!(item.expires > Date.now())) pending.delete(k);
  const prior = pending.get(match);
  if (player && prior) return prior;
  const id = crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, "0")).join("");
  const attempt = { match, id, expires: Date.now() + 5 * 60_000 };
  if (player) {
    pending.set(match, attempt);
    // Only public IDs, a version and a random request number. No credentials.
    saveAttempts();
  }
  return attempt;
}

function complete(attempt?: Attempt) {
  if (!attempt || pending.get(attempt.match)?.id !== attempt.id) return;
  pending.delete(attempt.match);
  saveAttempts();
}

export async function request<T>(
  path: string,
  body?: unknown,
  key?: string,
  session?: string,
  tankId?: string,
  player?: Challenge,
): Promise<T> {
  const payload = body ? JSON.stringify(body) : undefined;
  const challenge = path === "challenge" && payload ? challengeAttempt(player, payload) : undefined;
  // Only reads and idempotent challenges can be replayed safely. In particular,
  // never resubmit a registration or rotate a private credential on timeout.
  const retries = !body || challenge ? [650, 1800] : [];
  const headers = {
    ...(tankId ? { "X-Tank-Id": tankId } : {}),
    ...(session ? { "X-Tank-Session": session } : {}),
    ...(key ? { Authorization: "Bearer " + key } : {}),
    ...(body ? { "Content-Type": "application/json" } : {}),
    ...(challenge ? { "Idempotency-Key": challenge.id } : {}),
  };
  for (let i = 0; ; i++) {
    let res: Response | undefined;
    let data: T | undefined;
    try {
      res = await fetch("/api/tanks/" + path, {
        method: body ? "POST" : "GET",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
        headers,
        body: payload,
      });
      data = await res.json();
    } catch {
      // Proxies can return HTML, partial JSON or close the connection.
    }
    if (res?.ok && data != null && (!challenge || Array.isArray((data as { games?: unknown }).games))) {
      complete(challenge);
      return data;
    }
    const temporary = !res || res.ok || [408, 502, 503, 504].includes(res.status);
    if (temporary && i < retries.length) {
      if (challenge && i === 0) player?.onRetry?.();
      await new Promise((resolve) => setTimeout(resolve, retries[i]));
      continue;
    }
    const detail = (data as { error?: unknown } | undefined)?.error;
    if (res && !res.ok && (!temporary || res.status === 503) && typeof detail === "string")
      throw new Error(detail);
    const en = typeof location !== "undefined" && location.pathname.startsWith("/en/");
    if (challenge)
      throw new Error(en
        ? "Couldn’t confirm the result. Retry with the same opponents within 5 minutes to avoid a duplicate."
        : "暂时无法确认赛果。请在 5 分钟内用相同阵容重试，不会重复创建比赛。");
    throw new Error(en ? "Connection interrupted. Please try again." : "连接暂时中断，请稍后再试。");
  }
}

export function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
