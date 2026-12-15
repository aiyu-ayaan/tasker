-- Bisher war die ID der reine Inhalts-Hash; er wird zum Wert von `hash`.
CREATE TABLE `image_gone` (
	`key` text PRIMARY KEY NOT NULL,
	`mime` text NOT NULL,
	`image_id` text NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_image` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`hash` text NOT NULL,
	`folder_id` text,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`size` integer NOT NULL,
	`bytes` blob,
	`thumb` blob,
	`copy_from` text,
	`deleted_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_image`("id", "project_id", "hash", "folder_id", "name", "mime", "width", "height", "size", "bytes", "thumb", "copy_from", "deleted_at", "created_at", "updated_at", "version") SELECT "id", "project_id", "id", "folder_id", "name", "mime", "width", "height", "size", "bytes", "thumb", NULL, "deleted_at", "created_at", "updated_at", "version" FROM `image`;--> statement-breakpoint
DROP TABLE `image`;--> statement-breakpoint
ALTER TABLE `__new_image` RENAME TO `image`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `image_project_idx` ON `image` (`project_id`);--> statement-breakpoint
CREATE INDEX `image_deleted_idx` ON `image` (`deleted_at`);--> statement-breakpoint
CREATE INDEX `image_folder_idx` ON `image` (`folder_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `image_project_hash_idx` ON `image` (`project_id`,`hash`);