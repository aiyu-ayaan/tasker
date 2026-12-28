CREATE TABLE `canvas_item` (
	`id` text PRIMARY KEY NOT NULL,
	`note_id` text NOT NULL,
	`data` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `note`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `canvas_item_note_idx` ON `canvas_item` (`note_id`);--> statement-breakpoint
ALTER TABLE `note` ADD `type` text DEFAULT 'page' NOT NULL;