CREATE TABLE `replica_claims` (
	`record_id` text NOT NULL,
	`session_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`record_id`, `session_id`)
);
--> statement-breakpoint
CREATE TABLE `replica_kv` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `replica_records` (
	`id` text PRIMARY KEY NOT NULL,
	`game` text NOT NULL,
	`owner_id` text NOT NULL,
	`data_json` text NOT NULL,
	`secret_json` text DEFAULT '{}' NOT NULL,
	`owner_key` text,
	`calendar_id` text,
	`door` integer,
	`request_key` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `replica_records_request_key` ON `replica_records` (`owner_id`,`game`,`request_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `replica_records_calendar_door` ON `replica_records` (`calendar_id`,`door`);--> statement-breakpoint
CREATE INDEX `replica_records_owner_game` ON `replica_records` (`owner_id`,`game`);--> statement-breakpoint
CREATE TABLE `replica_saves` (
	`game` text NOT NULL,
	`session_id` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`game`, `session_id`)
);
--> statement-breakpoint
CREATE TABLE `replica_scores` (
	`id` text PRIMARY KEY NOT NULL,
	`game` text NOT NULL,
	`scope` text NOT NULL,
	`session_id` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`score` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `replica_scores_player_scope` ON `replica_scores` (`game`,`scope`,`session_id`);--> statement-breakpoint
CREATE INDEX `replica_scores_board` ON `replica_scores` (`game`,`scope`,`score`);--> statement-breakpoint
CREATE TABLE `replica_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `replica_tallies` (
	`game` text NOT NULL,
	`scope` text NOT NULL,
	`field` text NOT NULL,
	`session_id` text NOT NULL,
	`choice` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`game`, `scope`, `field`, `session_id`)
);
