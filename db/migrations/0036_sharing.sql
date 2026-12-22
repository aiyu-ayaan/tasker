CREATE TABLE `share_link` (
	`id` text PRIMARY KEY NOT NULL,
	`level` text NOT NULL,
	`role` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `share_member` (
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	PRIMARY KEY(`id`, `user_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_member_user_idx` ON `share_member` (`user_id`);