const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
const response = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: jsonHeaders });
const validKey = value => typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);
async function hashKey(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function cleanItem(item) {
  if (!item || typeof item !== "object") return null;
  const category = ["fresh", "chilled", "frozen", "pantry"].includes(item.category) ? item.category : null;
  const status = ["unknown", "present", "absent"].includes(item.status) ? item.status : null;
  const date = value => typeof value === "string" && /^20\d{2}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value);
  if (typeof item.id !== "string" || item.id.length < 1 || item.id.length > 80 ||
      typeof item.name !== "string" || item.name.trim().length < 1 || item.name.length > 80 ||
      !category || !status || !date(item.purchased)) return null;
  const checkDays = category === "fresh" || category === "chilled" ? Number(item.checkDays) : null;
  if (checkDays !== null && (!Number.isInteger(checkDays) || checkDays < 1 || checkDays > 365)) return null;
  if (item.nextCheck != null && !date(item.nextCheck)) return null;
  if (item.lastAnswered != null && !date(item.lastAnswered)) return null;
  return {
    id: item.id,
    name: item.name.trim(),
    category,
    purchased: item.purchased,
    source: String(item.source || "").slice(0, 40),
    status,
    checkDays,
    nextCheck: item.nextCheck || null,
    lastAnswered: item.lastAnswered || null,
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response(page, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }
    if (url.pathname !== "/api/items" && url.pathname !== "/api/migrate")
      return new Response("Not found", { status: 404 });
    if (!env.DB) return response({ error: "데이터베이스 연결이 없습니다." }, 503);
    const linkCode = request.headers.get("x-fridge-key");
    if (!validKey(linkCode))
      return response({ error: "연결 코드가 필요합니다." }, 401);
    const storageId = await hashKey(linkCode);
    try {
      if (url.pathname === "/api/migrate") {
        if (request.method !== "POST") return response({ error: "지원하지 않는 요청입니다." }, 405);
        if (request.headers.get("origin") !== url.origin) return response({ error: "다른 사이트에서의 변경은 허용하지 않습니다." }, 403);
        const raw = await request.text();
        if (raw.length > 2000) return response({ error: "요청이 너무 큽니다." }, 413);
        let payload;
        try { payload = JSON.parse(raw); } catch { return response({ error: "잘못된 변경 요청입니다." }, 400); }
        if (!validKey(payload?.newKey) || !Number.isInteger(payload.version) || payload.version < 0)
          return response({ error: "코드 변경 요청의 형식이 맞지 않습니다." }, 400);
        const newStorageId = await hashKey(payload.newKey);
        if (newStorageId === storageId) return response({ error: "같은 코드입니다." }, 400);
        const oldRow = await env.DB.prepare("SELECT version FROM fridge_data WHERE user_id = ?").bind(storageId).first();
        if ((oldRow?.version || 0) !== payload.version)
          return response({ error: "다른 기기에서 기록이 변경됐습니다." }, 409);
        const targetRow = await env.DB.prepare("SELECT version FROM fridge_data WHERE user_id = ?").bind(newStorageId).first();
        if (targetRow) return response({ error: "새 코드에 이미 기록이 있습니다." }, 409);
        let changed;
        try {
          if (oldRow) {
            changed = await env.DB.prepare("UPDATE fridge_data SET user_id = ? WHERE user_id = ? AND version = ?")
              .bind(newStorageId, storageId, payload.version).run();
          } else {
            changed = await env.DB.prepare("INSERT OR IGNORE INTO fridge_data (user_id, version, items) VALUES (?, ?, ?)")
              .bind(newStorageId, 1, "[]").run();
          }
        } catch {
          return response({ error: "새 코드에 이미 기록이 있거나 기록이 변경됐습니다." }, 409);
        }
        if (changed.meta.changes !== 1) return response({ error: "코드 변경이 충돌했습니다." }, 409);
        return response({ version: oldRow?.version || 1 });
      }
      if (request.method === "GET") {
        const row = await env.DB.prepare("SELECT version, items FROM fridge_data WHERE user_id = ?").bind(storageId).first();
        return response({ version: row?.version || 0, items: row ? JSON.parse(row.items) : [] });
      }
      if (request.method !== "PUT") return response({ error: "지원하지 않는 요청입니다." }, 405);
      if (request.headers.get("origin") !== url.origin) return response({ error: "다른 사이트에서의 저장은 허용하지 않습니다." }, 403);
      const raw = await request.text();
      if (raw.length > 300000) return response({ error: "기록이 너무 큽니다." }, 413);
      let payload;
      try { payload = JSON.parse(raw); } catch { return response({ error: "잘못된 저장 데이터입니다." }, 400); }
      if (!Number.isInteger(payload?.version) || payload.version < 0 ||
          !Array.isArray(payload.items) || payload.items.length > 500)
        return response({ error: "저장 데이터의 형식이 맞지 않습니다." }, 400);
      const items = payload.items.map(cleanItem);
      if (items.some(item => item === null) || new Set(items.map(item => item.id)).size !== items.length)
        return response({ error: "품목 데이터의 형식이 맞지 않습니다." }, 400);
      const nextVersion = payload.version + 1;
      let result;
      if (payload.version === 0) {
        result = await env.DB.prepare("INSERT OR IGNORE INTO fridge_data (user_id, version, items) VALUES (?, ?, ?)")
          .bind(storageId, nextVersion, JSON.stringify(items)).run();
      } else {
        result = await env.DB.prepare("UPDATE fridge_data SET version = ?, items = ? WHERE user_id = ? AND version = ?")
          .bind(nextVersion, JSON.stringify(items), storageId, payload.version).run();
      }
      if (result.meta.changes !== 1) return response({ error: "다른 기기에서 기록이 변경되었습니다." }, 409);
      return response({ version: nextVersion, count: items.length });
    } catch (error) {
      console.error("fridge-api", error);
      return response({ error: "서버에서 기록을 처리하지 못했습니다." }, 500);
    }
  },
};

