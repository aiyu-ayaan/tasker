ALTER TABLE `github_account` ADD `not_before` text;--> statement-breakpoint
ALTER TABLE `github_sync` ADD `mode` text DEFAULT 'time' NOT NULL;--> statement-breakpoint
ALTER TABLE `github_sync` ADD `every` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `github_sync` ADD `changes` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `github_sync` ADD `tried_at` text;--> statement-breakpoint
ALTER TABLE `github_sync` ADD `failures` integer DEFAULT 0 NOT NULL;