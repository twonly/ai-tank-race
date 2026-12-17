import assert from "node:assert/strict";
import test from "node:test";
import { request } from "../app/[lang]/tanks/util.ts";

const position = {tankId:"t_test",version:3};
const body = {opponentIds:["bot-comet","bot-rover"]};
const gateway = () => new Response("Bad Gateway", { status: 502 });
const result = () => Response.json({id:"m_recovered",games:[{}]});

test("HTTP 502 and interrupted responses keep the same ID until confirmation, including reload", async (t) => {
  const calls = [];
  const store = new Map();
  Object.defineProperty(globalThis, "sessionStorage", {configurable:true,value:{
    getItem:(k)=>store.get(k), setItem:(k,v)=>store.set(k,v), removeItem:(k)=>store.delete(k)
  }});
  t.after(()=>{delete globalThis.sessionStorage});
  t.mock.method(globalThis, "setTimeout", (cb) => queueMicrotask(cb));
  t.mock.method(globalThis, "fetch", async (_, opts) => {
    calls.push(opts.headers["Idempotency-Key"]);
    if (calls.length === 1) return gateway();
    if (calls.length === 2) return new Response('{"games":[');
    if (calls.length === 3) throw new TypeError("lost connection");
    return result();
  });
  let notifications = 0;
  const args = ["challenge", body, "private-key", undefined, undefined, {...position,onRetry:()=>notifications++}];
  await assert.rejects(request(...args), /5 分钟/);
  assert.equal(notifications,1);
  assert.equal(calls.length,3);
  assert.match(calls[0],/^[a-f0-9-]{32,36}$/);
  assert.equal(new Set(calls).size,1);
  assert(!JSON.stringify([...store]).includes("private-key"));
  const reloaded = await import("../app/[lang]/tanks/util.ts?reload");
  await reloaded.request("challenge",body,"private-key",undefined,undefined,{...position,version:4});
  assert.notEqual(calls[3],calls[0]);
  assert.equal((await reloaded.request(...args)).id,"m_recovered");
  assert.equal(calls[4],calls[0]);
  assert.equal(store.size,0);
  await reloaded.request(...args);
  assert.notEqual(calls[5],calls[0]);
});

test("retry a transient list failure, never replay key issuance or authentication errors", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "setTimeout", (cb) => queueMicrotask(cb));
  t.mock.method(globalThis, "fetch", async (path) => {
    calls.push(path);
    if (path.endsWith("/challenge")) return Response.json({error:"sign in"},{status:401});
    if (calls.length === 2) return Response.json({tanks:[]});
    return gateway();
  });
  assert.deepEqual(await request("list"),{tanks:[]});
  for(const p of ["submit","bind","recover"]) await assert.rejects(request(p,{}),/连接/);
  await assert.rejects(request("challenge",body,undefined,"token",position.tankId,position),/sign in/);
  assert.equal(calls.length,6);
});
