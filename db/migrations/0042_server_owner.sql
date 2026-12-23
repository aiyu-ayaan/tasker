ALTER TABLE `user` ADD `owner` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `user_owner_idx` ON `user` (`owner`) WHERE "user"."owner" = 1;--> statement-breakpoint
UPDATE `user` SET `owner` = 1 WHERE `id` = (SELECT `id` FROM `user` WHERE `admin` = 1 ORDER BY `created_at`, `rowid` LIMIT 1);