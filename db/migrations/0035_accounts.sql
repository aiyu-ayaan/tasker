CREATE TABLE `password_reset` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `resource_owner` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `resource_owner_user_idx` ON `resource_owner` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`avatar` text NOT NULL,
	`password_hash` text NOT NULL,
	`admin` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
ALTER TABLE `api_token` ADD `user_id` text REFERENCES user(id);--> statement-breakpoint
ALTER TABLE `session` ADD `user_id` text REFERENCES user(id);--> statement-breakpoint
-- The one account so far moves out of the settings and becomes the administrator.
INSERT INTO `user` (`id`, `email`, `name`, `avatar`, `password_hash`, `admin`)
SELECT 'u' || lower(hex(randomblob(9))), lower(trim(e.value)),
       COALESCE((SELECT value FROM setting WHERE key = 'account.name'), 'Account'),
       COALESCE((SELECT value FROM setting WHERE key = 'account.avatar'), '🙂'),
       p.value, 1
  FROM setting e JOIN setting p ON p.key = 'account.passwordHash'
 WHERE e.key = 'account.email' AND e.value <> '';--> statement-breakpoint
UPDATE `session` SET `user_id` = (SELECT id FROM `user`);--> statement-breakpoint
UPDATE `api_token` SET `user_id` = (SELECT id FROM `user`);--> statement-breakpoint
INSERT INTO `setting` (`key`, `value`, `updated_at`)
SELECT 'user.' || u.id || '.' || s.key, s.value, s.updated_at
  FROM setting s, `user` u WHERE s.key IN ('ui.theme', 'ui.font', 'ui.velocity');--> statement-breakpoint
DELETE FROM `setting` WHERE EXISTS (SELECT 1 FROM `user`)
   AND (key LIKE 'account.%' OR key IN ('ui.theme', 'ui.font', 'ui.velocity'));