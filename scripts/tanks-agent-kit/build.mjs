// Build the offline lab from the same parser and physics engine as the web app.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { Script } from "node:vm";
import ts from "typescript";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const hash = data => createHash("sha256").update(data).digest("hex");
const fingerprint = hash(read("../../lib/tanks/engine.ts"));

function compile(name) {
  const { outputText } = ts.transpileModule(read("../../lib/tanks/" + name + ".ts"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      newLine: ts.NewLineKind.LineFeed, removeComments: true,
    },
  });
  const code = outputText.replaceAll('require("./types.ts")', "types");
  if (code.includes("require(")) throw new Error("Unbundled dependency in " + name);
  return "(function(exports){" + code + "})(" + name + ");";
}

// Store a small, explicit set of files without compression. Fixed headers and UTF-8
// names make these ZIP bytes independent of timestamps, platform, and zlib version.
function zip(files) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(files)) {
    if (/tkr_[\w-]{43}|sb_secret_|sb_publishable_|sk-[a-zA-Z0-9_-]{24,}|\/Users\//.test(contents)) {
      throw new Error("Unexpected private data in " + name);
    }
    const file = Buffer.from("tokrace-agent/" + name);
    const data = Buffer.from(contents);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // UTF-8
    header.writeUInt16LE(0x0021, 12); // 1980-01-01
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(file.length, 26);
    local.push(header, file, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x0314, 4);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(0o100644 * 65536, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, file);
    offset += header.length + file.length + data.length;
  }

  const records = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(records.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, records, end]);
}

const modules = ["types", "engine", "strategy"].map(compile).join("\n");
const worker = read("worker.js.in").replace("/*__MODULES__*/", () => modules);
new Script(worker); // Parse the self-contained worker, without executing it.
const coach = read("coach.mjs.in").replace("__ENGINE__", fingerprint).replace("/*__WORKER__*/", () => worker);
const page = read("lab.html")
  .replace("__ENGINE__", fingerprint)
  .replace("__SHORT__", fingerprint.slice(0, 8))
  .replace("__WORKER__", () => JSON.stringify(worker).replaceAll("<", "\\u003c"))
  .replace("__SAMPLE__", () => read("sample.json").trim().replaceAll("<", "\\u003c"));
const files = {
  "LICENSE": read("../../LICENSE"),
  "AGENTS.md": read("AGENTS.md.in"),
  "README.md": read("README.md"),
  "START-HERE.md": read("START-HERE.md"),
  "coach.mjs": coach,
  "example.json": read("example.json"),
  "orbit.json": read("orbit.json"),
  "坦克训练室.html": page,
  "策略格式.md": read("../../public/tanks-agent.md").split("## 先离线训练")[0],
};
const bytes = zip(files);
const output = process.argv[2] || new URL("../../public/tanks-agent-kit.zip", import.meta.url);
writeFileSync(output, bytes, { flag: process.argv[2] ? "wx" : "w" });
console.log("tanks-agent-kit.zip SHA-256", hash(bytes));
