// A stand-in for api.sarvam.ai, following its documented message formats. No real service is called.
import { createServer } from "node:http";
import { createHash } from "node:crypto";

export function fakeSarvam({ chat, heard = [], key = "test-key" }) {
  const seen = { chat: [], voice: [], ear: null, bytes: 0, closed: 0 };
  const wav = () => { const n = 14400, b = Buffer.alloc(44 + n); b.write("RIFF"); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; };
  const srv = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.headers["api-subscription-key"] !== key) return send(403, { error: { message: "bad key", code: "invalid_api_key_error" } });
    const body = JSON.parse(raw);
    if (req.url === "/text-to-speech") { seen.voice.push(body); return send(200, { request_id: "1", audios: [wav().toString("base64")] }); }
    seen.chat.push(body);
    send(200, { choices: [{ index: 0, message: { role: "assistant", ...chat[seen.chat.length - 1] } }] });
  });
  srv.on("upgrade", (req, sock) => {
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64"), proto = req.headers["sec-websocket-protocol"];
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${proto}\r\n\r\n`);
    const tell = (o) => { const d = Buffer.from(JSON.stringify(o)); sock.write(Buffer.concat([d.length < 126 ? Buffer.from([0x81, d.length]) : Buffer.from([0x81, 126, d.length >> 8, d.length & 255]), d])); };
    seen.ear = new URL(req.url, "http://x").searchParams;
    if (proto !== `api-subscription-key.${key}`) { tell({ event: "error", code: "invalid_subscription_key", is_fatal: true, message: "bad key", status_code: 401 }); return sock.end(Buffer.from([0x88, 0])); }
    tell({ event: "session.begin", request_id: "1" });
    let buf = Buffer.alloc(0), n = 0, since = 0;
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 2) {
        let len = buf[1] & 127, at = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
        if (buf.length < at + 4 + len) return;
        const op = buf[0] & 15, mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((x, i) => x ^ mask[i % 4]);
        buf = buf.subarray(at + 4 + len);
        if (op === 8) { sock.end(Buffer.from([0x88, 0])); return; }
        const m = JSON.parse(data), size = Buffer.from(m.audio, "base64").length;
        seen.bytes += size; since += size;
        // About two seconds of sound, then the next thing the customer says.
        if (since >= 64000 && heard[n]) {
          tell({ event: "vad.speech_start", utterance_idx: n });
          tell({ event: "transcript.partial", utterance_idx: n, text: heard[n].slice(0, 6), language: "kn-IN" });
          tell({ event: "vad.speech_end", utterance_idx: n });
          tell({ event: "transcript.final", utterance_idx: n, text: heard[n], language: "kn-IN", language_confidence: 0.98 });
          n++; since = 0;
        }
      }
    });
    sock.on("close", () => { seen.closed++; }); sock.on("error", () => {});
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r({ seen, url: `http://127.0.0.1:${srv.address().port}`, stop: () => { srv.closeAllConnections(); srv.close(); } })));
}

export const kannadaOrder = {
  heard: ["ಎರಡು half ಗೋಬಿ ಬೇಕು", "ಆಶಾ, ಹೌದು ಮಾಡಿ"],
  chat: [
    { content: "ಎರಡು ಹಾಫ್ ಗೋಬಿ, 50 ರೂಪಾಯಿ. ಆರ್ಡರ್ ಹಾಕಲಾ?" },
    { content: null, tool_calls: [{ id: "p", type: "function", function: { name: "price_order", arguments: JSON.stringify({ items: [{ name: "Gobi", quantity: 2, plate: "half" }] }) } }] },
    { content: "ಎರಡು ಹಾಫ್ ಗೋಬಿ, 70 ರೂಪಾಯಿ. ನಿಮ್ಮ ಹೆಸರೇನು?" },
    { content: null, tool_calls: [{ id: "a", type: "function", function: { name: "place_order", arguments: JSON.stringify({ customer_name: "Not provided", notes: "" }) } }] },
    { content: null, tool_calls: [{ id: "b", type: "function", function: { name: "place_order", arguments: JSON.stringify({ customer_name: "ಆಶಾ", notes: "" }) } }] },
    { content: "**ಆರ್ಡರ್ ಆಯಿತು.** ಒಟ್ಟು 70 ರೂಪಾಯಿ. ಧನ್ಯವಾದ." },
  ],
};
