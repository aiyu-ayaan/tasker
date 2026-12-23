CREATE TABLE `ai_group` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`per_day` integer,
	`is_default` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_group_default_idx` ON `ai_group` (`is_default`) WHERE "ai_group"."is_default" = 1;--> statement-breakpoint
CREATE TABLE `ai_person` (
	`user_id` text PRIMARY KEY NOT NULL,
	`group_id` text,
	`per_day` integer,
	`unlimited` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `ai_group`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `ai_provider` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`base_url` text DEFAULT '' NOT NULL,
	`model` text NOT NULL,
	`key` text,
	`on` integer DEFAULT true NOT NULL,
	`sort` integer NOT NULL,
	`error` text,
	`error_at` text
);
--> statement-breakpoint
CREATE TABLE `ai_usage` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `ai_group` (`id`, `name`, `per_day`, `is_default`) VALUES ('aig_default', 'Everybody', 30, 1);
