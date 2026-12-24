CREATE TABLE `user_avatar` (
	`user_id` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`mime` text NOT NULL,
	`bytes` blob NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_avatar_id_unique` ON `user_avatar` (`id`);--> statement-breakpoint
ALTER TABLE `oauth_identity` ADD `picture` text;