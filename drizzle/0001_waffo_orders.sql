CREATE TABLE `waffo_credit_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`delta_free` integer NOT NULL,
	`delta_paid` integer NOT NULL,
	`kind` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`order_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `waffo_credit_ledger_session` ON `waffo_credit_ledger` (`session_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `waffo_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`request_key` text NOT NULL,
	`sku` text NOT NULL,
	`provider_product_id` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`mode` text NOT NULL,
	`kind` text NOT NULL,
	`units` integer DEFAULT 0 NOT NULL,
	`calendar_id` text,
	`door` integer,
	`note_slot` integer,
	`note_json` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`return_path` text NOT NULL,
	`binding_key` text NOT NULL,
	`fulfillment_id` text NOT NULL,
	`fulfillment_json` text,
	`provider_order_id` text,
	`event_id` text,
	`checkout_session_id` text,
	`checkout_url` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`paid_at` integer,
	`review_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `waffo_orders_session_request` ON `waffo_orders` (`session_id`,`request_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `waffo_orders_provider_order` ON `waffo_orders` (`mode`,`provider_order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `waffo_orders_fulfillment` ON `waffo_orders` (`fulfillment_id`);--> statement-breakpoint
CREATE TABLE `waffo_reservations` (
	`order_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`calendar_id` text NOT NULL,
	`door` integer,
	`session_id` text NOT NULL,
	`note_slot` integer,
	`state` text DEFAULT 'held' NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `waffo_wallets` (
	`session_id` text PRIMARY KEY NOT NULL,
	`free` integer DEFAULT 5 NOT NULL,
	`paid` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `replica_records` ADD `note_slot` integer;--> statement-breakpoint
ALTER TABLE `replica_sessions` ADD `cookie_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `replica_sessions_cookie_key_unique` ON `replica_sessions` (`cookie_key`);
--> statement-breakpoint
-- All guards and fulfillment effects execute in SQLite's single write
-- transaction. Provider HTTP calls and signature verification stay outside it.
CREATE TRIGGER waffo_ledger_apply BEFORE INSERT ON waffo_credit_ledger BEGIN
 SELECT RAISE(ABORT,'wallet_missing') WHERE NOT EXISTS(SELECT 1 FROM waffo_wallets WHERE session_id=NEW.session_id);
 SELECT RAISE(ABORT,'not_enough_credits') WHERE EXISTS(SELECT 1 FROM waffo_wallets WHERE session_id=NEW.session_id AND (free+NEW.delta_free<0 OR paid+NEW.delta_paid<0));
END;
--> statement-breakpoint
CREATE TRIGGER waffo_ledger_balance AFTER INSERT ON waffo_credit_ledger BEGIN
 UPDATE waffo_wallets SET free=free+NEW.delta_free,paid=paid+NEW.delta_paid,updated_at=NEW.created_at WHERE session_id=NEW.session_id;
END;
--> statement-breakpoint
CREATE TRIGGER waffo_reservation_guard BEFORE INSERT ON waffo_reservations WHEN NEW.state='held' BEGIN
 SELECT RAISE(ABORT,'calendar_not_found') WHERE NOT EXISTS(SELECT 1 FROM replica_records WHERE game='cal' AND id=NEW.calendar_id AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'already_golden') WHERE NEW.kind='gold' AND EXISTS(SELECT 1 FROM replica_records WHERE game='gold' AND json_extract(data_json,'$.to')=NEW.calendar_id AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'already_golden') WHERE NEW.kind='gold' AND EXISTS(SELECT 1 FROM waffo_reservations WHERE kind='gold' AND calendar_id=NEW.calendar_id AND state='held' AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000);
 SELECT RAISE(ABORT,'door_taken') WHERE NEW.kind='door' AND EXISTS(SELECT 1 FROM replica_records WHERE game='door' AND calendar_id=NEW.calendar_id AND door=NEW.door AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'door_reserved') WHERE NEW.kind='door' AND EXISTS(SELECT 1 FROM waffo_reservations WHERE kind='door' AND calendar_id=NEW.calendar_id AND door=NEW.door AND state='held' AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000);
 SELECT RAISE(ABORT,'slot_unavailable') WHERE NEW.kind='door' AND (EXISTS(SELECT 1 FROM replica_records WHERE game='door' AND calendar_id=NEW.calendar_id AND owner_id=NEW.session_id AND note_slot=NEW.note_slot AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM waffo_reservations WHERE kind='door' AND calendar_id=NEW.calendar_id AND session_id=NEW.session_id AND note_slot=NEW.note_slot AND state='held' AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000));
 SELECT RAISE(ABORT,'slots_full') WHERE NEW.kind='door' AND ((SELECT COUNT(*) FROM replica_records WHERE game='door' AND calendar_id=NEW.calendar_id AND owner_id=NEW.session_id AND deleted_at IS NULL)+(SELECT COUNT(*) FROM waffo_reservations WHERE kind='door' AND calendar_id=NEW.calendar_id AND session_id=NEW.session_id AND state='held' AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000))>=3;
END;
--> statement-breakpoint
CREATE TRIGGER waffo_door_guard BEFORE INSERT ON replica_records WHEN NEW.game='door' BEGIN
 SELECT RAISE(ABORT,'calendar_not_found') WHERE NOT EXISTS(SELECT 1 FROM replica_records WHERE game='cal' AND id=NEW.calendar_id AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'door_taken') WHERE EXISTS(SELECT 1 FROM replica_records WHERE game='door' AND calendar_id=NEW.calendar_id AND door=NEW.door AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'slot_unavailable') WHERE NEW.note_slot IS NULL OR NEW.note_slot<0 OR NEW.note_slot>2 OR EXISTS(SELECT 1 FROM replica_records WHERE game='door' AND calendar_id=NEW.calendar_id AND owner_id=NEW.owner_id AND note_slot=NEW.note_slot AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'door_reserved') WHERE EXISTS(SELECT 1 FROM waffo_reservations r WHERE r.kind='door' AND r.calendar_id=NEW.calendar_id AND r.door=NEW.door AND r.state='held' AND r.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000 AND NOT EXISTS(SELECT 1 FROM waffo_orders o WHERE o.id=r.order_id AND o.status='paid' AND o.fulfillment_id=NEW.id));
 SELECT RAISE(ABORT,'slot_unavailable') WHERE EXISTS(SELECT 1 FROM waffo_reservations r WHERE r.kind='door' AND r.calendar_id=NEW.calendar_id AND r.session_id=NEW.owner_id AND r.note_slot=NEW.note_slot AND r.state='held' AND r.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000 AND NOT EXISTS(SELECT 1 FROM waffo_orders o WHERE o.id=r.order_id AND o.status='paid' AND o.fulfillment_id=NEW.id));
 SELECT RAISE(ABORT,'slots_full') WHERE ((SELECT COUNT(*) FROM replica_records WHERE game='door' AND calendar_id=NEW.calendar_id AND owner_id=NEW.owner_id AND deleted_at IS NULL)+(SELECT COUNT(*) FROM waffo_reservations r WHERE r.kind='door' AND r.calendar_id=NEW.calendar_id AND r.session_id=NEW.owner_id AND r.state='held' AND r.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000 AND NOT EXISTS(SELECT 1 FROM waffo_orders o WHERE o.id=r.order_id AND o.status='paid' AND o.fulfillment_id=NEW.id)))>=3;
END;
--> statement-breakpoint
CREATE TRIGGER waffo_door_delivery AFTER INSERT ON replica_records WHEN NEW.game='door' BEGIN
 INSERT OR IGNORE INTO waffo_wallets(session_id,free,paid,updated_at) VALUES(NEW.owner_id,5,0,NEW.created_at);
 INSERT INTO waffo_credit_ledger(id,session_id,delta_free,delta_paid,kind,note,created_at)
 SELECT 'spend:'||NEW.id,NEW.owner_id,-MIN(free,CASE COALESCE(json_extract(NEW.data_json,'$.w'),'classic') WHEN 'classic' THEN 0 WHEN 'gold' THEN 5 WHEN 'frost' THEN 8 WHEN 'aurora' THEN 12 WHEN 'cocoa' THEN 12 WHEN 'wreath' THEN 12 WHEN 'globe' THEN 12 WHEN 'ginger' THEN 12 WHEN 'crown' THEN 12 WHEN 'deer' THEN 12 ELSE 999999 END),-MAX(0,(CASE COALESCE(json_extract(NEW.data_json,'$.w'),'classic') WHEN 'classic' THEN 0 WHEN 'gold' THEN 5 WHEN 'frost' THEN 8 WHEN 'aurora' THEN 12 WHEN 'cocoa' THEN 12 WHEN 'wreath' THEN 12 WHEN 'globe' THEN 12 WHEN 'ginger' THEN 12 WHEN 'crown' THEN 12 WHEN 'deer' THEN 12 ELSE 999999 END)-free),'wrap','Gift wrapping',NEW.created_at FROM waffo_wallets WHERE session_id=NEW.owner_id AND (CASE COALESCE(json_extract(NEW.data_json,'$.w'),'classic') WHEN 'classic' THEN 0 WHEN 'gold' THEN 5 WHEN 'frost' THEN 8 WHEN 'aurora' THEN 12 WHEN 'cocoa' THEN 12 WHEN 'wreath' THEN 12 WHEN 'globe' THEN 12 WHEN 'ginger' THEN 12 WHEN 'crown' THEN 12 WHEN 'deer' THEN 12 ELSE 999999 END)>0 AND NOT EXISTS(SELECT 1 FROM waffo_orders o WHERE o.fulfillment_id=NEW.id AND o.kind='door' AND o.status='paid' AND o.session_id=NEW.owner_id);
 INSERT INTO waffo_credit_ledger(id,session_id,delta_free,delta_paid,kind,note,created_at) VALUES('send:'||NEW.id,NEW.owner_id,3,0,'send','Sent an advent note',NEW.created_at);
 INSERT INTO replica_scores(id,game,scope,session_id,name,score,created_at,updated_at)
 VALUES('note:'||NEW.id,'cal',CASE NEW.note_slot WHEN 0 THEN 'rec:'||NEW.calendar_id WHEN 1 THEN 'k:'||NEW.calendar_id||'-2' ELSE 'k:'||NEW.calendar_id||'-3' END,NEW.owner_id,COALESCE(json_extract(NEW.data_json,'$.from'),'A friend'),(instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,1,1))-1)*101559956668416 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,2,1))-1)*2821109907456 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,3,1))-1)*78364164096 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,4,1))-1)*2176782336 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,5,1))-1)*60466176 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,6,1))-1)*1679616 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,7,1))-1)*46656 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,8,1))-1)*1296 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,9,1))-1)*36 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,10,1))-1)*1,NEW.created_at,NEW.created_at)
 ON CONFLICT(game,scope,session_id) DO UPDATE SET score=excluded.score,name=excluded.name,updated_at=excluded.updated_at;
END;
--> statement-breakpoint
CREATE TRIGGER waffo_gold_guard BEFORE INSERT ON replica_records WHEN NEW.game='gold' BEGIN
 SELECT RAISE(ABORT,'entitlement_required') WHERE NOT EXISTS(SELECT 1 FROM waffo_orders WHERE fulfillment_id=NEW.id AND kind='gold' AND status='paid' AND session_id=NEW.owner_id);
 SELECT RAISE(ABORT,'already_golden') WHERE EXISTS(SELECT 1 FROM replica_records WHERE game='gold' AND json_extract(data_json,'$.to')=json_extract(NEW.data_json,'$.to') AND deleted_at IS NULL);
END;
--> statement-breakpoint
CREATE TRIGGER waffo_gold_delivery AFTER INSERT ON replica_records WHEN NEW.game='gold' BEGIN
 INSERT INTO replica_scores(id,game,scope,session_id,name,score,created_at,updated_at)
 VALUES('gold:'||NEW.id,'cal','k:'||json_extract(NEW.data_json,'$.to')||'-gold',NEW.owner_id,COALESCE(json_extract(NEW.data_json,'$.from'),'A friend'),(instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,1,1))-1)*101559956668416 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,2,1))-1)*2821109907456 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,3,1))-1)*78364164096 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,4,1))-1)*2176782336 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,5,1))-1)*60466176 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,6,1))-1)*1679616 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,7,1))-1)*46656 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,8,1))-1)*1296 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,9,1))-1)*36 + (instr('0123456789abcdefghijklmnopqrstuvwxyz',substr(NEW.id,10,1))-1)*1,NEW.created_at,NEW.created_at)
 ON CONFLICT(game,scope,session_id) DO UPDATE SET score=excluded.score,name=excluded.name,updated_at=excluded.updated_at;
END;
--> statement-breakpoint
CREATE TRIGGER waffo_calendar_delete_guard BEFORE UPDATE OF deleted_at ON replica_records WHEN OLD.game='cal' AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'calendar_checkout_pending') WHERE EXISTS(SELECT 1 FROM waffo_reservations r JOIN waffo_orders o ON o.id=r.order_id WHERE r.calendar_id=OLD.id AND r.state='held' AND r.expires_at>CAST(strftime('%s','now') AS INTEGER)*1000 AND o.status='pending');
END;
--> statement-breakpoint
CREATE TRIGGER waffo_paid_guard BEFORE UPDATE OF status ON waffo_orders WHEN NEW.status='paid' AND OLD.status!='paid' BEGIN
 SELECT RAISE(ABORT,'entitlement_required') WHERE OLD.status NOT IN('pending','expired') OR NEW.provider_order_id IS NULL;
 SELECT RAISE(ABORT,'calendar_not_found') WHERE NEW.kind IN('gold','door') AND NOT EXISTS(SELECT 1 FROM replica_records WHERE game='cal' AND id=NEW.calendar_id AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'already_golden') WHERE NEW.kind='gold' AND EXISTS(SELECT 1 FROM replica_records WHERE game='gold' AND json_extract(data_json,'$.to')=NEW.calendar_id AND deleted_at IS NULL);
 SELECT RAISE(ABORT,'already_golden') WHERE NEW.kind='gold' AND EXISTS(SELECT 1 FROM waffo_reservations WHERE order_id!=NEW.id AND kind='gold' AND calendar_id=NEW.calendar_id AND state='held' AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000);
 SELECT RAISE(ABORT,'door_reserved') WHERE NEW.kind='door' AND EXISTS(SELECT 1 FROM waffo_reservations WHERE order_id!=NEW.id AND kind='door' AND calendar_id=NEW.calendar_id AND (door=NEW.door OR (session_id=NEW.session_id AND note_slot=NEW.note_slot)) AND state='held' AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000);
END;
--> statement-breakpoint
CREATE TRIGGER waffo_paid_fulfillment AFTER UPDATE OF status ON waffo_orders WHEN NEW.status='paid' AND OLD.status!='paid' BEGIN
 INSERT OR IGNORE INTO waffo_wallets(session_id,free,paid,updated_at) VALUES(NEW.session_id,5,0,NEW.updated_at);
 INSERT INTO waffo_credit_ledger(id,session_id,delta_free,delta_paid,kind,note,order_id,created_at)
 SELECT NEW.fulfillment_id,NEW.session_id,0,NEW.units,'purchase','Purchased snowflakes',NEW.id,NEW.updated_at WHERE NEW.kind='snowflakes';
 INSERT INTO replica_records(id,game,owner_id,data_json,secret_json,calendar_id,door,note_slot,request_key,created_at,updated_at)
 SELECT NEW.fulfillment_id,NEW.kind,NEW.session_id,NEW.note_json,'{}',CASE WHEN NEW.kind='door' THEN NEW.calendar_id ELSE NULL END,NEW.door,NEW.note_slot,'waffo:'||NEW.id,NEW.updated_at,NEW.updated_at WHERE NEW.kind IN('door','gold');
 UPDATE waffo_orders SET fulfillment_json=CASE NEW.kind WHEN 'snowflakes' THEN json_object('kind','snowflakes','units',NEW.units) WHEN 'gold' THEN json_object('kind','gold','calendar_id',NEW.calendar_id,'record_id',NEW.fulfillment_id) ELSE json_object('kind','door','calendar_id',NEW.calendar_id,'record_id',NEW.fulfillment_id,'door',NEW.door) END WHERE id=NEW.id;
 UPDATE waffo_reservations SET state='fulfilled' WHERE order_id=NEW.id;
END;
