CREATE TABLE `catalog` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`columns` text DEFAULT '[]' NOT NULL,
	`rows` text DEFAULT '[]' NOT NULL,
	`view` text DEFAULT 'table' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `catalog_project_idx` ON `catalog` (`project_id`);--> statement-breakpoint
CREATE TABLE `pillar` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`desc` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `pillar_project_idx` ON `pillar` (`project_id`);--> statement-breakpoint
CREATE TABLE `section_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` text NOT NULL,
	`at` text NOT NULL,
	`kind` text NOT NULL,
	`before` text DEFAULT '' NOT NULL,
	`after` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `section_log_task_idx` ON `section_log` (`task_id`,`at`);--> statement-breakpoint
CREATE TABLE `section_pillar` (
	`task_id` text NOT NULL,
	`pillar_id` text NOT NULL,
	PRIMARY KEY(`task_id`, `pillar_id`),
	FOREIGN KEY (`task_id`) REFERENCES `task`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pillar_id`) REFERENCES `pillar`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `section_pillar_pillar_idx` ON `section_pillar` (`pillar_id`);--> statement-breakpoint
CREATE TABLE `term` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`term` text DEFAULT '' NOT NULL,
	`desc` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `project`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `term_project_idx` ON `term` (`project_id`);--> statement-breakpoint
ALTER TABLE `task` ADD `maturity` text;--> statement-breakpoint
ALTER TABLE `task` ADD `section_id` text REFERENCES task(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `task_section_idx` ON `task` (`section_id`);--> statement-breakpoint
-- Die Doku wird zum Designbuch: jede Seite ein Abschnitt mit Reifegrad „Idee“,
-- ohne Titelbild. Tiefer als Ebene 3 rückt der Server beim Start hoch.
UPDATE `task` SET `maturity` = 'idee', `doc` = 1, `cover_image_id` = NULL WHERE `id` IN (
  WITH RECURSIVE `d`(`id`) AS (
    SELECT `id` FROM `task` WHERE `doc` = 1 AND `parent_id` IS NULL
    UNION ALL
    SELECT `t`.`id` FROM `task` `t` JOIN `d` ON `t`.`parent_id` = `d`.`id`
  )
  SELECT `id` FROM `d`
);
