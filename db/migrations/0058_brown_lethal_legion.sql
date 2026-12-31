CREATE TABLE `share_sub` (
	`id` text NOT NULL,
	`project_id` text NOT NULL,
	PRIMARY KEY(`id`, `project_id`)
);

--> statement-breakpoint
-- People listed on a project keep the sub-projects they had. Links do not: they never showed them.
INSERT OR IGNORE INTO `share_sub` (`id`, `project_id`)
WITH RECURSIVE down(root, id) AS (
	SELECT p.id, p.id FROM project p WHERE p.id IN (SELECT id FROM share_member) AND p.id NOT IN (SELECT id FROM share_link)
	UNION SELECT down.root, p.id FROM project p JOIN down ON p.parent_id = down.id
) SELECT root, id FROM down;
