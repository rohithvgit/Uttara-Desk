import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openDb } from "./src/db.js";
import { TEMPLATES, newShop, cleanShop } from "./src/shops.js";
import { startCall, callerSays, endCall, publicCall, brainNow } from "./src/agent.js";
import { patchToday, todayOf, usualOn } from "./src/today.js";
import { tick, askOf, ringOwner, answerOwner, ownerSays } from "./src/ownercall.js";
import { sarvamReady, useKeyFile, sarvamVoice, openEar, hearSound, closeEar } from "./src/sarvam.js";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const FILES = { "/mark.png": "image/png", "/icon-192.png": "image/png", "/icon-512.png": "image/png", "/manifest.webmanifest": "application/manifest+json" };
const NEXT = { order: ["new", "ready", "done", "cancelled"], booking: ["new", "done", "cancelled"], message: ["new", "done"] };

export function makeServer(db, now = () => new Date()) {
  if (!db.list("shop").length) for (const type of ["grocery", "restaurant", "salon", "clinic", "repair"]) db.add("shop", "", newShop(type));
  if (!db.list("shop").some((s) => s.type === "tiffin")) db.add("shop", "", newShop("tiffin"));
  const shopOf = (id) => { const s = db.get("shop", id); if (!s) throw new Error("Shop not found."); return s; };

  const routes = {
    "GET /api/start": () => ({ shops: db.list("shop").map(({ id, name, type }) => ({ id, name, type })), types: Object.entries(TEMPLATES).map(([id, t]) => ({ id, label: t.label })), brain: brainNow(), voice: sarvamReady() }),
    "POST /api/shops": (_, b) => db.add("shop", "", newShop(b.type, String(b.name ?? "").trim().slice(0, 80))),
    "GET /api/shops/:id": ([id]) => ({
      shop: { ...shopOf(id), ask: askOf(shopOf(id)) }, today: todayOf(shopOf(id), now()), usual: Object.fromEntries(shopOf(id).items.map((i) => [i.name, usualOn(i, todayOf(shopOf(id), now()).date)])), canRepeat: !!patchToday(shopOf(id), {}, now()).lastDay, calls: db.list("call", id).slice(0, 100).map((c) => publicCall(db, c)),
      orders: db.list("order", id), bookings: db.list("booking", id), messages: db.list("message", id), questions: db.list("question", id).filter((q) => q.status === "new"),
    }),
    "PUT /api/shops/:id": ([id], b) => db.save("shop", cleanShop(shopOf(id), b)),
    "PUT /api/shops/:id/today": ([id], b) => db.save("shop", patchToday(shopOf(id), b, now())),
    "POST /api/shops/:id/calls": ([id], b) => publicCall(db, startCall(db, shopOf(id), b.from)),
    "POST /api/shops/:id/ring": ([id]) => publicCall(db, ringOwner(db, shopOf(id), now())),
    "POST /api/calls/:id/answer": ([id]) => publicCall(db, answerOwner(db, id)),
    "POST /api/calls/:id/say": ([id], b) => (db.get("call", id)?.type === "owner" ? publicCall(db, ownerSays(db, id, b.text, now())) : callerSays(db, id, b.text, now)),
    "POST /api/calls/:id/end": ([id]) => endCall(db, id),
    "POST /api/records/:kind/:id": ([kind, id], b) => {
      const r = NEXT[kind] && db.get(kind, id);
      if (!r || !NEXT[kind].includes(b.status)) throw new Error("That change isn't possible.");
      return db.save(kind, { ...r, status: b.status });
    },
    "POST /api/shops/:id/questions/:qid": ([id, qid], b) => {
      const shop = shopOf(id), q = db.get("question", qid), a = String(b.answer ?? "").trim().slice(0, 600);
      if (!q || q.status !== "new") throw new Error("Question not found.");
      if (a) db.save("shop", { ...shop, faqs: [...shop.faqs, { q: q.question, a }] });
      return db.save("question", { ...q, status: a ? "answered" : "dismissed" });
    },
  };
  const table = Object.entries(routes).map(([k, fn]) => { const [method, path] = k.split(" "); return { method, fn, re: new RegExp("^" + path.replace(/:\w+/g, "([\\w-]+)") + "$") }; });

  return createServer(async (req, res) => {
    const send = (code, body, type = "application/json") => { res.writeHead(code, { "content-type": type.startsWith("image/") ? type : type + "; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN" }); res.end(type === "application/json" ? JSON.stringify(body) : body); };
    try {
      // There is no login yet, so only this computer may use the dashboard.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "")) return send(403, { error: "Local use only." });
      const path = new URL(req.url, "http://localhost").pathname;
      if (req.method === "GET" && path === "/") return send(200, readFileSync(at("public/index.html")), "text/html");
      if (req.method === "GET" && Object.hasOwn(FILES, path)) return send(200, readFileSync(at("public" + path)), FILES[path]);
      const ear = path.match(/^\/api\/calls\/([\w-]+)\/listen$/), sound = path.match(/^\/api\/calls\/([\w-]+)\/sound$/);
      const r = ear || sound || path === "/api/voice" ? {} : table.find((x) => x.method === req.method && x.re.test(path));
      if (!r) return send(404, { error: "Not found." });
      if (req.method === "GET" && ear) {
        const call = db.get("call", ear[1]);
        if (call?.status !== "live" || !sarvamReady()) return send(400, { error: "The microphone needs a live call and a Sarvam key." });
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" }); res.write(":\n\n");
        openEar(call.id, db.get("shop", call.shopId), (e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
        return req.on("close", () => closeEar(call.id));
      }
      if (req.method === "POST" && sound) {
        if (req.headers["content-type"] !== "application/octet-stream") return send(415, { error: "Sound only." });
        const parts = []; let size = 0;
        for await (const c of req) { if ((size += c.length) > 400_000) return send(413, { error: "Too large." }); parts.push(c); }
        hearSound(sound[1], Buffer.concat(parts));
        return send(200, {});
      }
      let body = {};
      if (req.method !== "GET") {
        if (!/^application\/json/.test(req.headers["content-type"] ?? "")) return send(415, { error: "JSON only." });
        let raw = ""; req.setEncoding("utf8");
        for await (const c of req) if ((raw += c).length > 300_000) return send(413, { error: "Too large." });
        body = JSON.parse(raw || "{}");
      }
      if (path === "/api/voice") {
        if (req.method !== "POST") return send(404, { error: "Not found." });
        const wav = await sarvamVoice(body.text);
        res.writeHead(200, { "content-type": "audio/wav", "cache-control": "no-store" }); return res.end(wav);
      }
      send(200, await r.fn(path.match(r.re).slice(1), body));
    } catch (e) { send(400, { error: e.message }); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  useKeyFile(process.env.SARVAM_KEY_FILE || at(".env"));
  const port = Number(process.env.PORT || 4310);
  const db = openDb(process.env.DB_FILE || at("data/shops.db")), check = () => { try { tick(db); } catch (e) { console.error("Reminder check failed:", e.message); } };
  setInterval(check, 15_000);
  makeServer(db).listen(port, "127.0.0.1", () => console.log(`Uttara Desk: http://localhost:${port} (brain: ${brainNow()})`));
}
