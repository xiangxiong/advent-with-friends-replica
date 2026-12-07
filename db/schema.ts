import { integer, primaryKey, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";

export const replicaSessions = sqliteTable("replica_sessions", {
  id: text("id").primaryKey(),
  cookieKey: text("cookie_key").unique(),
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
  noteSlot: integer("note_slot"),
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

export const waffoWallets = sqliteTable("waffo_wallets", {
  sessionId: text("session_id").primaryKey(),
  free: integer("free").notNull().default(5),
  paid: integer("paid").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});

export const waffoOrders = sqliteTable("waffo_orders", {
  id: text("id").primaryKey(), sessionId: text("session_id").notNull(),
  requestKey: text("request_key").notNull(), sku: text("sku").notNull(),
  providerProductId: text("provider_product_id").notNull(),
  amount: integer("amount").notNull(), currency: text("currency").notNull(),
  mode: text("mode").notNull(), kind: text("kind").notNull(), units: integer("units").notNull().default(0),
  calendarId: text("calendar_id"), door: integer("door"), noteSlot: integer("note_slot"), noteJson: text("note_json"),
  status: text("status").notNull().default("pending"),
  returnPath: text("return_path").notNull(), bindingKey: text("binding_key").notNull(),
  fulfillmentId: text("fulfillment_id").notNull(), fulfillmentJson: text("fulfillment_json"),
  providerOrderId: text("provider_order_id"), eventId: text("event_id"),
  checkoutSessionId: text("checkout_session_id"), checkoutUrl: text("checkout_url"),
  expiresAt: integer("expires_at").notNull(), createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(), paidAt: integer("paid_at"), reviewReason: text("review_reason"),
}, (table) => [
  uniqueIndex("waffo_orders_session_request").on(table.sessionId, table.requestKey),
  uniqueIndex("waffo_orders_provider_order").on(table.mode, table.providerOrderId),
  uniqueIndex("waffo_orders_fulfillment").on(table.fulfillmentId),
]);

export const waffoReservations = sqliteTable("waffo_reservations", {
  orderId: text("order_id").primaryKey(), kind: text("kind").notNull(),
  calendarId: text("calendar_id").notNull(), door: integer("door"),
  sessionId: text("session_id").notNull(), noteSlot: integer("note_slot"),
  state: text("state").notNull().default("held"), expiresAt: integer("expires_at").notNull(),
});

export const waffoCreditLedger = sqliteTable("waffo_credit_ledger", {
  id: text("id").primaryKey(), sessionId: text("session_id").notNull(),
  deltaFree: integer("delta_free").notNull(), deltaPaid: integer("delta_paid").notNull(),
  kind: text("kind").notNull(), note: text("note").notNull().default(""),
  orderId: text("order_id"), createdAt: integer("created_at").notNull(),
}, (table) => [index("waffo_credit_ledger_session").on(table.sessionId, table.createdAt)]);
