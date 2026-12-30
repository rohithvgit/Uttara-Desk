import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { newShop, cleanShop } from "../src/shops.js";
import { startCall, callerSays } from "../src/agent.js";
import { makeActions, opensNext } from "../src/actions.js";
import { systemPrompt } from "../src/claude.js";

const at = (h, m = 0) => new Date(2027, 0, 6, h, m), HOURS = { open: "07:00", breakStart: "10:00", breakEnd: "17:00", close: "21:30" };
const make = (type, extra = {}) => { const db = openDb(":memory:"), s = newShop(type); return { db, shop: db.add("shop", "", cleanShop(s, { ...s, ...HOURS, ...extra })) }; };
const talk = async ({ db, shop }, lines, now) => { const c = db.save("call", { ...startCall(db, shop, "1"), brain: "demo" }); let r; for (const l of lines) r = await callerSays(db, c.id, l, () => now); return r.transcript.at(-1).text; };

test("two openings a day are spoken and ordering in the break says when", async () => {
  const x = make("tiffin");
  assert.match(await talk(x, ["what are your hours"], at(8)), /7 AM to 10 AM, and again from 5 PM to 9:30 PM/i);
  const order = ["2 vada", "no", "Asha", "yes"];
  assert.match(await talk(x, order, at(13)), /We open at 5 PM, so it will be ready after that/i);
  assert.doesNotMatch(await talk(x, order, at(18)), /We open at/);
  assert.deepEqual([at(6), at(8), at(10), at(17), at(22)].map((n) => opensNext(x.shop, n)), ["07:00", null, "17:00", null, null]);
  assert.match(systemPrompt(x.shop, at(8)), /Open 07:00 to 10:00 and 17:00 to 21:30/);
});
test("no bookings inside the break", () => {
  const { db, shop } = make("salon");
  const free = makeActions(db, shop, { id: "c" }, () => at(6)).check_slots({ date: "2027-01-07", service: "Haircut" }).free_times;
  assert.ok(free.includes("09:30") && free.includes("17:00"));
  assert.ok(!free.some((t) => t > "09:30" && t < "17:00"));
});
test("break times are checked, and an empty shop invents nothing", async () => {
  for (const b of [{ breakEnd: "" }, { breakStart: "06:00" }, { breakEnd: "22:00" }, { breakStart: "18:00" }]) assert.throws(() => make("tiffin", b));
  const x = make("tiffin", { items: [], faqs: [], address: "" });
  assert.match(await talk(x, ["what is on the menu"], at(8)), /sent that question to the owner/);
  assert.match(await talk(x, ["where are you located"], at(8)), /sent that question to the owner/);
});
