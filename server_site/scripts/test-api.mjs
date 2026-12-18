import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Script } from "node:vm";

const source = await readFile(resolve(import.meta.dirname, "../dist/server/index.js"), "utf8");
const client = await readFile(resolve(import.meta.dirname, "../client.html"), "utf8");
new Script(client.slice(client.lastIndexOf("<script>") + 8, client.lastIndexOf("</script>")));
const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const records = new Map();
const aliases = new Map();
const attempts = new Map();
const db = {
  async batch(statements) { return Promise.all(statements.map(statement => statement.run())); },
  prepare(sql) {
    return {
      bind(...args) {
        return {
          async first() {
            if (sql.startsWith("SELECT failures")) return attempts.get(args[0]) || null;
            if (sql.startsWith("SELECT user_id FROM fridge_alias")) return aliases.get(args[0]) || null;
            return records.get(args[0]) || null;
          },
          async run() {
            if (sql.startsWith("INSERT INTO auth_throttle")) {
              const previous = attempts.get(args[0]);
              if (!previous || previous.expires_at <= args[2]) attempts.set(args[0], { failures: 1, expires_at: args[1] });
              else previous.failures += 1;
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("INSERT OR IGNORE INTO fridge_alias")) {
              if (aliases.has(args[0])) return { meta: { changes: 0 } };
              aliases.set(args[0], { user_id: args[1], kind: sql.includes("'custom'") ? "custom" : "auto" });
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("DELETE FROM fridge_alias WHERE user_id")) {
              let changes = 0;
              for (const [alias, value] of aliases) if (value.user_id === args[0] && value.kind === "custom") { aliases.delete(alias); changes++; }
              return { meta: { changes } };
            }
            if (sql.startsWith("DELETE FROM fridge_alias")) {
              const existed = aliases.delete(args[0]);
              return { meta: { changes: existed ? 1 : 0 } };
            }
            if (sql.startsWith("UPDATE fridge_alias SET user_id")) {
              let changes = 0;
              for (const [alias, value] of aliases) if (value.user_id === args[1]) { value.user_id = args[0]; changes++; }
              return { meta: { changes } };
            }
            if (sql.startsWith("INSERT")) {
              if (records.has(args[0])) return { meta: { changes: 0 } };
              records.set(args[0], { version: args[1], items: args[2] });
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("UPDATE fridge_data SET user_id")) {
              const old = records.get(args[1]);
              if (!old || old.version !== args[2] || records.has(args[0])) return { meta: { changes: 0 } };
              records.set(args[0], old);
              records.delete(args[1]);
              return { meta: { changes: 1 } };
            }
            const old = records.get(args[2]);
            if (!old || old.version !== args[3]) return { meta: { changes: 0 } };
            records.set(args[2], { version: args[0], items: args[1] });
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};
const base = "https://example.test";
const env = { DB: db, RATE_LIMIT_SECRET: "test-only-rate-limit-secret" };
const codeA = "abcdefghijklmnopqrstuv";
const codeB = "ABCDEFGHIJKLMNOPQRSTUV";
const codeC = "0123456789abcdefghijkl";
const codeD = "zzzzzzzzzzzzzzzzzzzzzz";
const codeE = "eeeeeeeeeeeeeeeeeeeeee";
const codeF = "ffffffffffffffffffffff";
const codeG = "gggggggggggggggggggggg";
const codeH = "hhhhhhhhhhhhhhhhhhhhhh";
const codeI = "iiiiiiiiiiiiiiiiiiiiii";
const codeJ = "jjjjjjjjjjjjjjjjjjjjjj";
const get = (code, ip = "203.0.113.1") => worker.fetch(new Request(base + "/api/items", { headers: { ...(code ? { "x-fridge-key": code } : {}), "cf-connecting-ip": ip } }), env);
const put = (code, body, origin = base, ip = "203.0.113.1") => worker.fetch(new Request(base + "/api/items", {
  method: "PUT",
  headers: { origin, "content-type": "application/json", "x-fridge-key": code, "cf-connecting-ip": ip },
  body: JSON.stringify(body),
}), env);
const migrate = (code, body, origin = base, ip = "203.0.113.1") => worker.fetch(new Request(base + "/api/migrate", {
  method: "POST",
  headers: { origin, "content-type": "application/json", "x-fridge-key": code, "cf-connecting-ip": ip },
  body: JSON.stringify(body),
}), env);
const alias = (code, body) => worker.fetch(new Request(base + "/api/alias", {
  method: "POST",
  headers: { origin: base, "content-type": "application/json", "x-fridge-key": code, "cf-connecting-ip": "203.0.113.1" },
  body: JSON.stringify(body),
}), env);

assert.equal((await get()).status, 401);
assert.equal((await put(codeA, { version: 0, items: [] }, "https://other.example")).status, 403);
assert.equal((await migrate(codeA, { newKey: codeC, version: 0 }, "https://other.example")).status, 403);
assert.deepEqual(await (await get(codeA)).json(), { version: 0, items: [] });
const item = { id: "1", name: "오이", category: "fresh", purchased: "2026-12-17", source: "전자영수증", status: "unknown", checkDays: 5, nextCheck: "2026-12-22", lastAnswered: null };
assert.equal((await put(codeA, { version: 0, items: [item] })).status, 200);
assert.equal((await (await get(codeA)).json()).items[0].name, "오이");
assert.deepEqual(await (await get(codeB)).json(), { version: 0, items: [] });
assert.equal((await put(codeA, { version: 0, items: [] })).status, 409);
assert.equal((await put(codeA, { version: 1, items: [{ ...item, status: "absent" }] })).status, 200);
assert.equal((await (await get(codeA)).json()).items[0].status, "absent");
assert.equal((await put(codeA, { version: 2, items: [{ ...item, name: "" }] })).status, 400);
assert.equal((await put(codeB, { version: 0, items: [] })).status, 200);
assert.equal((await migrate(codeA, { newKey: codeB, version: 2, preserveCurrent: true })).status, 409);
assert.equal((await migrate(codeA, { newKey: codeC, version: 2, preserveCurrent: true })).status, 200);
assert.equal((await (await get(codeA)).json()).items[0].status, "absent");
assert.equal((await (await get(codeC)).json()).items[0].status, "absent");
assert.equal((await put(codeC, { version: 2, items: [{ ...item, status: "present" }] })).status, 200);
assert.equal((await (await get(codeA)).json()).items[0].status, "present");
assert.equal((await migrate(codeC, { newKey: codeE, version: 3, preserveCurrent: false })).status, 200);
assert.deepEqual(await (await get(codeC)).json(), { version: 0, items: [] });
assert.equal((await (await get(codeA)).json()).items[0].status, "present");
assert.equal((await (await get(codeE)).json()).items[0].status, "present");
assert.equal((await migrate(codeA, { newKey: codeI, version: 3, preserveCurrent: true })).status, 200);
assert.deepEqual(await (await get(codeE)).json(), { version: 0, items: [] });
assert.equal((await (await get(codeI)).json()).items[0].status, "present");
assert.equal((await put(codeF, { version: 0, items: [item] })).status, 200);
assert.equal((await alias(codeF, { newKey: codeG, version: 1 })).status, 200);
assert.equal((await migrate(codeF, { newKey: codeH, version: 1, preserveCurrent: false })).status, 200);
assert.equal((await (await get(codeG)).json()).items[0].name, "오이");
assert.equal((await (await get(codeH)).json()).items[0].name, "오이");
assert.deepEqual(await (await get(codeF)).json(), { version: 0, items: [] });
assert.equal((await migrate(codeG, { newKey: codeJ, version: 1, preserveCurrent: true })).status, 200);
assert.deepEqual(await (await get(codeH)).json(), { version: 0, items: [] });
assert.equal((await (await get(codeG)).json()).items[0].name, "오이");
assert.equal((await (await get(codeJ)).json()).items[0].name, "오이");
for (let i = 0; i < 20; i++) assert.equal((await get(codeD, "198.51.100.7")).status, 200);
assert.equal((await get(codeI, "198.51.100.7")).status, 429);
assert.equal((await get(codeI, "198.51.100.8")).status, 200);
console.log("API checks passed: shared automatic/custom access, synchronized updates, password changes, legacy alias, throttling");

