import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { newShop, cleanShop, TEMPLATES } from "../src/shops.js";
import { startCall, callerSays, endCall } from "../src/agent.js";
import { makeActions } from "../src/actions.js";
import { findItems, parseTime, parseDate } from "../src/demo.js";
import { systemPrompt } from "../src/claude.js";
import { makeServer } from "../server.js";

const now = () => new Date(2027, 0, 6, 12, 0); // a Wednesday
function phone(type) {
  const db = openDb(":memory:"), shop = db.add("shop", "", newShop(type));
  const call = db.save("call", { ...startCall(db, shop, "555-0142"), brain: "demo" });
  return { db, shop, call, async say(...lines) { let c; for (const l of lines) c = await callerSays(db, call.id, l, now); return c.transcript.at(-1).text; } };
}

test("grocery: order with two items, delivery and a correct total", async () => {
  const p = phone("grocery");
  assert.match(await p.say("I want 2 milk and three brown breads"), /2 Milk 1 litre and 3 Brown bread/);
  assert.match(await p.say("that's all", "delivery", "5 Lake Street", "my name is Asha"), /₹255/);
  assert.equal(p.db.list("order", p.shop.id).length, 0, "nothing is saved before yes");
  await p.say("yes");
  const [o] = p.db.list("order", p.shop.id);
  assert.deepEqual([o.total, o.customer, o.address, o.phone], [255, "Asha", "5 Lake Street", "555-0142"]);
});
test("grocery: unavailable items are refused and prices are quoted", async () => {
  const p = phone("grocery");
  assert.match(await p.say("give me one paneer"), /isn't available/);
  assert.match(await phone("grocery").say("how much is the basmati rice"), /₹620/);
});
test("restaurant: food order and table booking both work", async () => {
  const p = phone("restaurant");
  await p.say("1 butter chicken and 2 garlic naan", "no that's all", "pickup", "Ravi", "yes");
  assert.equal(p.db.list("order", p.shop.id)[0].total, 440);
  await p.say("book a table tomorrow at 7 pm", "Ravi", "yes");
  assert.equal(p.db.list("booking", p.shop.id)[0].time, "19:00");
});
test("salon: booking step by step, and no double booking", async () => {
  const p = phone("salon");
  assert.match(await p.say("I need a haircut"), /Which day/);
  await p.say("tomorrow", "5 pm", "Meera", "yes");
  const [b] = p.db.list("booking", p.shop.id);
  assert.deepEqual([b.service, b.date, b.time], ["Haircut", "2027-01-07", "17:00"]);
  const other = p.db.save("call", { ...startCall(p.db, p.shop, "555-0143"), brain: "demo" });
  const r = await callerSays(p.db, other.id, "haircut tomorrow at 5:15 pm", now);
  assert.match(r.transcript.at(-1).text, /isn't free/);
});
test("clinic: closed day, emergency and owner message", async () => {
  assert.match(await phone("clinic").say("doctor appointment on sunday"), /nothing free on Sunday/);
  assert.match(await phone("clinic").say("my father has chest pain"), /emergency number/);
  const p = phone("clinic");
  await p.say("I want to talk to a human", "Kiran", "please send my bill");
  assert.equal(p.db.list("message", p.shop.id)[0].reason, "please send my bill");
});
test("repair: hours, saying no at confirmation, cancelling", async () => {
  assert.match(await phone("repair").say("what time do you close?"), /10 AM to 8 PM/);
  const p = phone("repair");
  assert.match(await p.say("screen replacement tomorrow at 3 pm", "Dev", "no"), /which day and time/i);
  await p.say("never mind");
  assert.equal(p.db.list("booking", p.shop.id).length, 0);
});
test("unknown questions go to the owner, and the taught answer is used", async () => {
  const p = phone("salon");
  assert.match(await p.say("Do you have parking?"), /don't want to guess/);
  assert.equal(p.db.list("question", p.shop.id)[0].question, "Do you have parking?");
  p.db.save("shop", { ...p.shop, faqs: [{ q: "Do you have parking?", a: "Yes, behind the shop." }] });
  assert.match(await p.say("no", "is there parking"), /behind the shop/);
});
test("shared rules block invented items, quantities, dates and delivery", () => {
  const p = phone("salon"), a = makeActions(p.db, p.shop, p.call, now);
  assert.throws(() => a.book_appointment({ customer_name: "A", service: "Tattoo", date: "2027-01-07", time: "12:00" }), /not on this shop/);
  for (const date of ["2027-01-05", "2027-02-30", "2028-01-01"]) assert.throws(() => a.check_slots({ date, service: "Haircut" }));
  const g = phone("grocery"), b = makeActions(g.db, { ...g.shop, delivery: false }, g.call, now);
  const o = { customer_name: "A", items: [{ name: "Milk 1 litre", quantity: 1 }], fulfilment: "delivery", address: "x", notes: "" };
  assert.throws(() => b.place_order(o), /does not deliver/);
  assert.throws(() => b.place_order({ ...o, items: [{ name: "Milk 1 litre", quantity: -2 }], fulfilment: "pickup" }), /quantity/);
});
test("if the AI fails, the caller gets a callback instead of silence", async () => {
  const p = phone("grocery");
  p.db.save("call", { ...p.db.get("call", p.call.id), brain: "claude" });
  const c = await callerSays(p.db, p.call.id, "hello", now, async () => { throw new Error("test failure"); });
  assert.match(c.transcript.at(-1).text, /call you back/);
  assert.equal(p.db.list("message", p.shop.id)[0].urgent, true);
  endCall(p.db, p.call.id);
  await assert.rejects(callerSays(p.db, p.call.id, "hi", now), /ended/);
});
test("parsers and templates", () => {
  const shop = newShop("restaurant");
  assert.equal(findItems(shop, "2 garlic naan and butter chicken").find((f) => f.item.name === "Butter chicken").quantity, 1);
  assert.equal(parseTime("at 7", shop), "19:00"); assert.equal(parseTime("5:30 p.m.", shop), "17:30");
  assert.equal(parseDate("friday", now()), "2027-01-08");
  for (const t of Object.keys(TEMPLATES)) { cleanShop({}, newShop(t)); assert.match(systemPrompt(newShop(t), now()), /Never invent prices/); }
  assert.throws(() => cleanShop({}, { ...shop, close: "09:00" }), /Closing time/);
});
test("web server: full call, teaching, and outside hosts refused", async (t) => {
  const srv = makeServer(openDb(":memory:")).listen(0, "127.0.0.1"); t.after(() => srv.close());
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const api = async (p, b, method = b ? "POST" : "GET") => { const r = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); return { code: r.status, ...(await r.json()) }; };
  const { shops } = await api("/api/start"); assert.equal(shops.length, 6);
  const c = await api(`/api/shops/${shops[0].id}/calls`, { from: "555-0142" });
  assert.equal(c.transcript.length, 1);
  assert.equal((await api(`/api/calls/${c.id}/say`, { text: "" })).code, 400);
  assert.equal((await fetch(base + "/api/shops", { method: "POST", body: "{}" })).status, 415);
  const { request } = await import("node:http");
  const code = await new Promise((r) => request(base + "/api/start", { headers: { host: "evil.example" } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(code, 403);
});
