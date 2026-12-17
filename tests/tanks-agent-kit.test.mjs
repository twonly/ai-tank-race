import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";

const run = promisify(execFile);
const build = fileURLToPath(new URL("../scripts/tanks-agent-kit/build.mjs", import.meta.url));

// The kit uses uncompressed UTF-8 entries. Check them without requiring unzip.
function readKit(bytes) {
  const files = new Map();
  let pos = 0;
  while (bytes.readUInt32LE(pos) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(pos + 8), 0);
    const end = pos + 30 + bytes.readUInt16LE(pos + 26);
    const name = bytes.toString("utf8", pos + 30, end);
    const start = end + bytes.readUInt16LE(pos + 28);
    const contents = bytes.subarray(start, start + bytes.readUInt32LE(pos + 18));
    assert.equal(crc32(contents), bytes.readUInt32LE(pos + 14));
    assert.ok(!files.has(name));
    files.set(name, contents);
    pos = start + contents.length;
  }
  assert.equal(bytes.readUInt32LE(pos), 0x02014b50);
  const trailer = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(trailer), 0x06054b50);
  assert.equal(bytes.readUInt16LE(trailer + 10), files.size);
  assert.equal(bytes.readUInt32LE(trailer + 16), pos);
  return files;
}

test("offline kit builds reproducibly and runs a seeded comparison without project dependencies", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "tokrace-kit-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const archive of ["a.zip", "b.zip"]) {
    await run(process.execPath, [build, archive], { cwd });
  }
  const bytes = readFileSync(join(cwd, "a.zip"));
  assert.ok(bytes.equals(readFileSync(join(cwd, "b.zip"))));
  const files = readKit(bytes);
  const expected = ["LICENSE", "AGENTS.md", "README.md", "START-HERE.md", "coach.mjs",
    "example.json", "orbit.json", "坦克训练室.html", "策略格式.md"];
  assert.deepEqual([...files.keys()].sort(), expected.map(name => "tokrace-agent/" + name).sort());
  assert.doesNotMatch(files.get("tokrace-agent/坦克训练室.html").toString(), /__(WORKER|SAMPLE|ENGINE|SHORT)__/);
  for (const name of ["coach.mjs", "orbit.json", "example.json"]) {
    writeFileSync(join(cwd, name), files.get("tokrace-agent/" + name));
  }
  const args = ["coach.mjs", "compare", "orbit.json", "example.json", "--seed", "911000"];
  const { stdout } = await run(process.execPath, args, { cwd });
  const { mode, seed, total, results } = JSON.parse(stdout);
  assert.equal(mode, "compare");
  assert.equal(seed, 911000);
  assert.equal(total, 144);
  for (const [key, count] of [["four", 48], ["duel", 24]]) {
    const { before, after, maps } = results[key];
    assert.equal(maps.length, 12);
    for (const run of [before, after]) assert.equal(run.wins + run.draws + run.losses, count);
  }
});
