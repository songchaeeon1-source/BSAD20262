import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Script } from "node:vm";

const source = await readFile(resolve(import.meta.dirname, "../dist/server/index.js"), "utf8");
const client = await readFile(resolve(import.meta.dirname, "../client.html"), "utf8");
new Script(client.slice(client.lastIndexOf("<script>") + 8, client.lastIndexOf("</script>")));
const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const records = new Map();
const db = {
  prepare(sql) {
    return {
      bind(...args) {
        return {
          async first() {
            return records.get(args[0]) || null;
          },
          async run() {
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
const codeA = "abcdefghijklmnopqrstuv";
const codeB = "ABCDEFGHIJKLMNOPQRSTUV";
const codeC = "0123456789abcdefghijkl";
const get = code => worker.fetch(new Request(base + "/api/items", { headers: code ? { "x-fridge-key": code } : {} }), { DB: db });
const put = (code, body) => worker.fetch(new Request(base + "/api/items", {
  method: "PUT",
  headers: { origin: base, "content-type": "application/json", "x-fridge-key": code },
  body: JSON.stringify(body),
}), { DB: db });
const migrate = (code, body) => worker.fetch(new Request(base + "/api/migrate", {
  method: "POST",
  headers: { origin: base, "content-type": "application/json", "x-fridge-key": code },
  body: JSON.stringify(body),
}), { DB: db });

assert.equal((await get()).status, 401);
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
assert.equal((await migrate(codeA, { newKey: codeB, version: 2 })).status, 409);
assert.equal((await migrate(codeA, { newKey: codeC, version: 2 })).status, 200);
assert.deepEqual(await (await get(codeA)).json(), { version: 0, items: [] });
assert.equal((await (await get(codeC)).json()).items[0].status, "absent");
console.log("API checks passed: code validation, persistence, isolation, conflict, migration, item validation");

