// Checks our side of the Claude loop against a stand-in server. It does not call the real API.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

test("claude loop: runs tools, returns errors to the model, keeps history append-only", async (t) => {
  const seen = [];
  const use = (id, name, input) => ({ content: [{ type: "tool_use", id, name, input }], stop_reason: "tool_use" });
  const order = { customer_name: "Asha", fulfilment: "pickup", address: "", notes: "" };
  const script = [
    use("t1", "place_order", { ...order, items: [{ name: "Gold bar", quantity: 1 }] }),
    use("t2", "place_order", { ...order, items: [{ name: "Milk 1 litre", quantity: 2 }] }),
    { content: [{ type: "text", text: "Done, that is 120." }], stop_reason: "end_turn" },
  ];
  const srv = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    seen.push({ url: req.url, beta: req.headers["anthropic-beta"], body: JSON.parse(raw) });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", usage: { input_tokens: 1, output_tokens: 1 }, ...script[seen.length - 1] }));
  }).listen(0, "127.0.0.1");
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise((r) => srv.once("listening", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  process.env.ANTHROPIC_API_KEY = "test-only";
  const { openDb } = await import("../src/db.js"), { newShop } = await import("../src/shops.js"), { startCall, callerSays } = await import("../src/agent.js");
  const db = openDb(":memory:"), shop = db.add("shop", "", newShop("grocery")), call = startCall(db, shop, "555-0142");
  assert.equal(call.brain, "claude");
  const c = await callerSays(db, call.id, "two milks please, yes confirm");
  assert.equal(c.transcript.at(-1).text, "Done, that is 120.");
  assert.equal(c.system, undefined, "the prompt is not sent to the browser");
  assert.equal(db.list("order", shop.id)[0].total, 120);
  assert.equal(seen.length, 3);
  assert.equal(seen[1].body.messages.at(-1).content[0].is_error, true);
  assert.deepEqual(seen[2].body.messages.slice(0, seen[1].body.messages.length), seen[1].body.messages);
  assert.equal(seen[0].body.system, seen[2].body.system);
  assert.ok(seen[0].beta.includes("server-side-fallback") && seen[0].body.tools.every((x) => x.strict));
});
