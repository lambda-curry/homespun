CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`file` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`mime` text NOT NULL,
	`bytes` integer NOT NULL,
	`width` integer,
	`height` integer,
	`duration_ms` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`label` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_sent_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`task` text NOT NULL,
	`source` text NOT NULL,
	`cron` text,
	`run_at` integer,
	`timezone` text NOT NULL,
	`input` text,
	`enabled` integer DEFAULT true NOT NULL,
	`retries` integer DEFAULT 0 NOT NULL,
	`grace_ms` integer NOT NULL,
	`next_run_at` integer,
	`attempt` integer DEFAULT 0 NOT NULL,
	`revision` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `schedules_due` ON `schedules` (`enabled`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`schedule_id` text NOT NULL,
	`revision` text,
	`task` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`scheduled_for` integer,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`deadline` integer NOT NULL,
	`pid` integer,
	`output` text
);
--> statement-breakpoint
CREATE INDEX `task_runs_history` ON `task_runs` (`schedule_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `task_runs_one_running` ON `task_runs` (`schedule_id`) WHERE "task_runs"."status" = 'running';