ALTER TABLE `milestone` ADD `done_by` text;--> statement-breakpoint
ALTER TABLE `note` ADD `created_by` text;--> statement-breakpoint
ALTER TABLE `task` ADD `done_by` text;--> statement-breakpoint
-- Until now nobody wrote down who did something. Where only the owner can change things it was the owner; where others can, nobody knows.
UPDATE `task` SET `done_by` = (SELECT o.user_id FROM resource_owner o WHERE o.id = task.project_id)
WHERE status = 'done' AND project_id NOT IN (
	WITH RECURSIVE shared(id) AS (
		SELECT id FROM share_member WHERE role = 'edit'
		UNION SELECT id FROM share_link WHERE role = 'edit'
		UNION SELECT p.id FROM project p JOIN shared ON p.parent_id = shared.id
	) SELECT id FROM shared
);
--> statement-breakpoint
UPDATE `milestone` SET `done_by` = (SELECT o.user_id FROM resource_owner o WHERE o.id = milestone.project_id)
WHERE status = 'done' AND project_id NOT IN (
	WITH RECURSIVE shared(id) AS (
		SELECT id FROM share_member WHERE role = 'edit'
		UNION SELECT id FROM share_link WHERE role = 'edit'
		UNION SELECT p.id FROM project p JOIN shared ON p.parent_id = shared.id
	) SELECT id FROM shared
);
--> statement-breakpoint
UPDATE `note` SET `created_by` = (SELECT o.user_id FROM resource_owner o WHERE o.id = note.project_id)
WHERE project_id NOT IN (
	WITH RECURSIVE shared(id) AS (
		SELECT id FROM share_member WHERE role = 'edit'
		UNION SELECT id FROM share_link WHERE role = 'edit'
		UNION SELECT p.id FROM project p JOIN shared ON p.parent_id = shared.id
	) SELECT id FROM shared
);
