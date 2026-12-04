import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Execute the real generated migrations against SQLite, exposing the D1 subset
// used by this application. This keeps SQL constraints in the integration tests.
export function createTestEnvironment() {
  const sqlite = new DatabaseSync(":memory:");
  const migrationDirectory = fileURLToPath(new URL("../drizzle/", import.meta.url));
  for (const filename of readdirSync(migrationDirectory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(`${migrationDirectory}/${filename}`, "utf8"));
  }
  class Statement {
    constructor(sql, values = []) { this.sql = sql; this.values = values; }
    bind(...values) { return new Statement(this.sql, values); }
    async first(column) {
      const row = sqlite.prepare(this.sql).get(...this.values);
      return row ? (column ? row[column] : row) : null;
    }
    async all() { return { results: sqlite.prepare(this.sql).all(...this.values), success: true, meta: {} }; }
    async run() {
      const result = sqlite.prepare(this.sql).run(...this.values);
      return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
    }
  }
  const DB = {
    prepare(sql) { return new Statement(sql); },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = [];
        for (const statement of statements) result.push(await statement.run());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  };
  return { env: { DB }, sqlite, close: () => sqlite.close() };
}

export function createTestClient(handler, env) {
  let token;
  return {
    get token() { return token; },
    async request(path, data, options = {}) {
      const headers = new Headers(options.headers || {});
      if (token) headers.set("x-gf-v", token);
      if (data !== undefined) headers.set("content-type", "application/json");
      const request = new Request(`https://replica.example.test${path}`, { method: options.method || (data === undefined ? "GET" : "POST"), headers, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
      const response = await handler(request, env);
      if (!response) return { status: 404, data: null, response };
      token = response.headers.get("x-gf-v") || token;
      const content = await response.json();
      return { status: response.status, data: content, response };
    },
  };
}
