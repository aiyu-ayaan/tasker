CREATE TABLE `github_account` (
	`user_id` text PRIMARY KEY NOT NULL,
	`login` text NOT NULL,
	`sealed` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `github_sync` (
	`project_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`repo` text NOT NULL,
	`private` integer NOT NULL,
	`sealed_key` text,
	`hash` text,
	`at` text,
	`error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `github_sync_user_idx` ON `github_sync` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `github_sync_repo_idx` ON `github_sync` (`repo`);