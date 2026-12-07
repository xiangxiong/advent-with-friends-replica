import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Execute the real generated migrations against SQLite, exposing the D1 subset
// used by this application. This keeps SQL constraints in the integration tests.
export function createTestEnvironment(options = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const migrationDirectory = fileURLToPath(new URL("../drizzle/", import.meta.url));
  const applied = new Set();
  function migrate(maximum = Infinity) {
    for (const filename of readdirSync(migrationDirectory).filter((name) => name.endsWith(".sql")).sort()) {
      if (Number(filename.split("_")[0]) > maximum || applied.has(filename)) continue;
      sqlite.exec(readFileSync(`${migrationDirectory}/${filename}`, "utf8"));
      applied.add(filename);
    }
  }
  migrate(options.maxMigration ?? Infinity);
  class Statement {
    constructor(sql, values = []) { this.sql = sql; this.values = values; }
    bind(...values) { return new Statement(this.sql, values); }
    async first(column) {
      const row = sqlite.prepare(this.sql).get(...this.values);
      return row ? (column ? row[column] : row) : null;
    }
    async all() { return { results: sqlite.prepare(this.sql).all(...this.values), success: true, meta: {} }; }
    runSync() {
      const result = sqlite.prepare(this.sql).run(...this.values);
      return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
    }
    async run() { return this.runSync(); }
  }
  const DB = {
    prepare(sql) { return new Statement(sql); },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = [];
        // A real D1 batch is indivisible. Do not yield between SQLite writes,
        // or concurrent test requests would accidentally join this transaction.
        for (const statement of statements) result.push(statement.runSync());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  };
  return { env: { DB }, sqlite, migrate, close: () => sqlite.close() };
}

export function createTestClient(handler, env) {
  let token, cookie;
  return {
    get token() { return token; },
    get cookie() { return cookie; },
    async request(path, data, options = {}) {
      const headers = new Headers(options.headers || {});
      if (token) headers.set("x-gf-v", token);
      if (cookie) headers.set("cookie", cookie);
      if (data !== undefined) headers.set("content-type", "application/json");
      const request = new Request(`https://replica.example.test${path}`, { method: options.method || (data === undefined ? "GET" : "POST"), headers, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      const response = await handler(request, env);
      if (!response) return { status: 404, data: null, response };
      token = response.headers.get("x-gf-v") || token;
      cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie;
      const content = await response.json();
      return { status: response.status, data: content, response };
    },
  };
}
