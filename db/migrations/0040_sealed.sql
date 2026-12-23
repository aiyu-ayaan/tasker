CREATE TABLE `account_key` (
	`user_id` text PRIMARY KEY NOT NULL,
	`proof` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `project_key` (
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`wrapped` text NOT NULL,
	PRIMARY KEY(`project_id`, `user_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_key_user_idx` ON `project_key` (`user_id`);--> statement-breakpoint
ALTER TABLE `project` ADD `sealed` integer DEFAULT false NOT NULL;