CREATE TABLE `agent_grant` (
	`token_id` text NOT NULL,
	`project_id` text NOT NULL,
	`caps` text NOT NULL,
	PRIMARY KEY(`token_id`, `project_id`),
	FOREIGN KEY (`token_id`) REFERENCES `api_token`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `agent_request` (
	`id` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`project` text NOT NULL,
	`caps` text NOT NULL,
	`create_projects` integer DEFAULT false NOT NULL,
	`reason` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	`decided_at` text,
	FOREIGN KEY (`token_id`) REFERENCES `api_token`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_request_token_idx` ON `agent_request` (`token_id`);--> statement-breakpoint
ALTER TABLE `api_token` ADD `access` text;--> statement-breakpoint
ALTER TABLE `api_token` ADD `create_projects` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Tokens from before permissions existed keep working as they did; the person can narrow them in the settings.
UPDATE `api_token` SET `access` = 'read,create,edit,delete', `create_projects` = 1;