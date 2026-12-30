import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(file) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY, kind TEXT, shop TEXT, at TEXT, json TEXT); CREATE INDEX IF NOT EXISTS docs_i ON docs(kind, shop, at)");
  const read = (r) => r && { ...JSON.parse(r.json), id: r.id, at: r.at };
  return {
    add(kind, shop, doc) {
      const id = randomUUID(), at = new Date().toISOString();
      db.prepare("INSERT INTO docs VALUES(?,?,?,?,?)").run(id, kind, shop, at, JSON.stringify(doc));
      return { ...doc, id, at };
    },
    get: (kind, id) => read(db.prepare("SELECT * FROM docs WHERE kind=? AND id=?").get(kind, id)),
    save(kind, doc) {
      const { id, at, ...rest } = doc;
      db.prepare("UPDATE docs SET json=? WHERE kind=? AND id=?").run(JSON.stringify(rest), kind, id);
      return doc;
    },
    list: (kind, shop) => (shop
      ? db.prepare("SELECT * FROM docs WHERE kind=? AND shop=? ORDER BY at DESC").all(kind, shop)
      : db.prepare("SELECT * FROM docs WHERE kind=? ORDER BY at").all(kind)).map(read),
  };
}
