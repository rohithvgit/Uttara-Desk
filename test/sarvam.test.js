// Checks our side of the Sarvam connection against a stand-in. It does not call the real service.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeSarvam, kannadaOrder } from "./fake-sarvam.js";
import { openDb } from "../src/db.js";
import { newShop } from "../src/shops.js";
import { makeServer } from "../server.js";

const now = () => new Date(2027, 0, 6, 18, 0);
async function setup(t, opts = {}) {
  const fake = await fakeSarvam({ ...kannadaOrder, ...opts });
  process.env.SARVAM_URL = fake.url; process.env.SARVAM_API_KEY = opts.myKey ?? "test-key";
  const db = openDb(":memory:"), s = newShop("tiffin"), srv = makeServer(db, now);
  const id = db.add("shop", "", { ...s, name: "SLV", closedDays: [], items: [{ name: "Gobi", price: 60, half: 35, kind: "product", inStock: true }] }).id;
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => { fake.stop(); srv.closeAllConnections(); srv.close(); delete process.env.SARVAM_API_KEY; delete process.env.SARVAM_URL; });
  const base = `http://127.0.0.1:${srv.address().port}/api/`;
  const post = async (p, b, type = "application/json") => { const r = await fetch(base + p, { method: "POST", headers: { "content-type": type }, body: type === "application/json" ? JSON.stringify(b) : b }); return r.headers.get("content-type").includes("json") ? r.json() : r; };
  return { fake, db, id, base, post };
}

test("a Kannada order: tool errors go back to the model, the order is saved, the key stays private", async (t) => {
  const { fake, db, id, base, post } = await setup(t);
  assert.deepEqual((({ brain, voice }) => ({ brain, voice }))(await (await fetch(base + "start")).json()), { brain: "sarvam", voice: true });
  const c = await post(`shops/${id}/calls`, { from: "1" });
  assert.match(c.transcript[0].text, /ನಮಸ್ಕಾರ, SLV/);
  const mid = await post(`calls/${c.id}/say`, { text: kannadaOrder.heard[0] });
  assert.match(mid.transcript.at(-1).text, /70 ರೂಪಾಯಿ/); assert.doesNotMatch(JSON.stringify(mid.transcript), /50 ರೂ/, "a wrong total is never spoken");
  const end = await post(`calls/${c.id}/say`, { text: kannadaOrder.heard[1] });
  assert.equal(end.transcript.at(-1).text, "ಆರ್ಡರ್ ಆಯಿತು. ಒಟ್ಟು 70 ರೂಪಾಯಿ. ಧನ್ಯವಾದ.");
  assert.equal(db.list("order", id)[0].total, 70);
  const first = fake.seen.chat[0], third = fake.seen.chat.at(-2);
  assert.match(fake.seen.chat[1].messages.at(-1).content, /not from the list/);
  assert.equal(first.model, "sarvam-105b-conversations"); assert.equal(first.tools.length, 4);
  assert.match(third.messages.at(-1).content, /Ask the caller for a name/); assert.equal(third.messages.at(-1).tool_call_id, "a");
  assert.doesNotMatch(JSON.stringify(end) + JSON.stringify(db.get("call", c.id)), /test-key/);
  const v = await post("voice", { text: "ನಮಸ್ಕಾರ" });
  assert.equal(v.headers.get("content-type"), "audio/wav"); assert.equal(Buffer.from(await v.arrayBuffer()).toString("latin1", 0, 4), "RIFF");
  await post("voice", { text: "Hello" });
  assert.deepEqual(fake.seen.voice.map((x) => x.language_code), ["kn-IN", "en-IN"]);
});

test("sound goes to Sarvam, words come back, and hanging up closes the ear", async (t) => {
  const { fake, id, base, post } = await setup(t);
  const c = await post(`shops/${id}/calls`, { from: "1" }), stream = await fetch(`${base}calls/${c.id}/listen`), read = stream.body.getReader();
  let got = "";
  for (let i = 0; i < 25; i++) await post(`calls/${c.id}/sound`, Buffer.alloc(3200), "application/octet-stream");
  while (!got.includes('"final"')) got += new TextDecoder().decode((await read.read()).value);
  assert.match(got, /"type":"start","n":0/); assert.match(got, /ಎರಡು half ಗೋಬಿ ಬೇಕು/);
  assert.equal(fake.seen.ear.get("language_code"), "auto"); assert.deepEqual(JSON.parse(fake.seen.ear.get("keyterms")), ["Gobi"]);
  await post(`calls/${c.id}/end`, {});
  for (let i = 0; i < 50 && !fake.seen.closed; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(fake.seen.closed, 1);
});

test("a wrong key is explained in plain words", async (t) => {
  const { id, base, post } = await setup(t, { myKey: "wrong" });
  const c = await post(`shops/${id}/calls`, { from: "1" });
  assert.match((await post(`calls/${c.id}/say`, { text: "ಇಡ್ಲಿ" })).notice, /did not accept the key/);
  const c2 = await post(`shops/${id}/calls`, { from: "1" }), read = (await fetch(`${base}calls/${c2.id}/listen`)).body.getReader();
  let got = ""; while (!got.includes("error")) got += new TextDecoder().decode((await read.read()).value);
  assert.match(got, /did not accept the key/);
});

test("the app, not the model, checks half plates and false 'order placed' claims", async (t) => {
  const price = (id, plate) => ({ content: null, tool_calls: [{ id, type: "function", function: { name: "price_order", arguments: JSON.stringify({ items: [{ name: "Gobi", quantity: 1, plate }] }) } }] });
  const { fake, db, id, post } = await setup(t, { chat: [price("a", "full"), { content: "Full plate or half plate?" }, price("b", "full"), { content: "Your order is placed." }, { content: "One full gobi, 60 rupees. Your name?" }] });
  const c = await post(`shops/${id}/calls`, { from: "1" });
  assert.equal((await post(`calls/${c.id}/say`, { text: "I want one gobi" })).transcript.at(-1).text, "Full plate or half plate?");
  assert.match(fake.seen.chat[1].messages.at(-1).content, /full plate or half plate/);
  assert.match(fake.seen.chat[0].messages[0].content, /Answer only in English/);
  assert.equal((await post(`calls/${c.id}/say`, { text: "Full plate" })).transcript.at(-1).text, "One full gobi, 60 rupees. Your name?");
  assert.equal(db.list("order", id).length, 0);
});
