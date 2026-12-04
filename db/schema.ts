import { integer, primaryKey, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";

export const replicaSessions = sqliteTable("replica_sessions", {
  id: text("id").primaryKey(),
  name: text("name").notNull().default(""),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const replicaRecords = sqliteTable("replica_records", {
  id: text("id").primaryKey(),
  game: text("game").notNull(),
  ownerId: text("owner_id").notNull(),
  dataJson: text("data_json").notNull(),
  secretJson: text("secret_json").notNull().default("{}"),
  ownerKey: text("owner_key"),
  calendarId: text("calendar_id"),
  door: integer("door"),
  requestKey: text("request_key"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  deletedAt: integer("deleted_at"),
}, (table) => [
  uniqueIndex("replica_records_request_key").on(table.ownerId, table.game, table.requestKey),
  // A deleted note releases the door by clearing these two nullable fields.
  uniqueIndex("replica_records_calendar_door").on(table.calendarId, table.door),
  index("replica_records_owner_game").on(table.ownerId, table.game),
]);

export const replicaClaims = sqliteTable("replica_claims", {
  recordId: text("record_id").notNull(),
  sessionId: text("session_id").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [primaryKey({ columns: [table.recordId, table.sessionId] })]);

export const replicaScores = sqliteTable("replica_scores", {
  id: text("id").primaryKey(),
  game: text("game").notNull(),
  scope: text("scope").notNull(),
  sessionId: text("session_id").notNull(),
  name: text("name").notNull().default(""),
  score: integer("score").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [
  uniqueIndex("replica_scores_player_scope").on(table.game, table.scope, table.sessionId),
  index("replica_scores_board").on(table.game, table.scope, table.score),
]);

export const replicaSaves = sqliteTable("replica_saves", {
  game: text("game").notNull(),
  sessionId: text("session_id").notNull(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.game, table.sessionId] })]);

export const replicaTallies = sqliteTable("replica_tallies", {
  game: text("game").notNull(),
  scope: text("scope").notNull(),
  field: text("field").notNull(),
  sessionId: text("session_id").notNull(),
  choice: text("choice").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [primaryKey({ columns: [table.game, table.scope, table.field, table.sessionId] })]);

export const replicaKv = sqliteTable("replica_kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
