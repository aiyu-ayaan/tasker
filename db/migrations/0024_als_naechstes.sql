-- „Als Nächstes“ wird ein Platz in der Spur statt eines Status.
ALTER TABLE `task` ADD `up_next` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- „Als Nächstes“ war bisher der Status Bereit – was dort stand, bleibt dort stehen.
UPDATE `task` SET `up_next` = 1 WHERE `status` = 'ready';
