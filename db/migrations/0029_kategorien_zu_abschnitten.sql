-- Kategorien gibt es nicht mehr – die Abschnitte des Designbuchs treten an
-- ihre Stelle. Jede Kategorie wird ein Abschnitt (Reifegrad „Idee“, hinten an
-- die Kapitel des Projekts gehängt, von A bis Z), ihr Titelbild wandert mit,
-- und ihre Aufgaben ohne Abschnitt bekommen den neuen.
--
-- Tabelle und Spalte `category_id` bleiben leer in der Datenbank: die Spalte
-- ginge nur mit Neuaufbau der Task-Tabelle weg, und der würde über die
-- Fremdschlüssel abhängige Zeilen mitlöschen (wie bei 0014).
CREATE TABLE `__cat_section` (`cat_id` text NOT NULL, `section_id` text NOT NULL, `ord` integer NOT NULL);--> statement-breakpoint
INSERT INTO `__cat_section` (`cat_id`, `section_id`, `ord`)
SELECT `c`.`id`, 't' || lower(hex(randomblob(9))),
  (SELECT coalesce(max(`t`.`sort_order`), -1) FROM `task` `t`
    WHERE `t`.`project_id` = `c`.`project_id` AND `t`.`doc` = 1 AND `t`.`parent_id` IS NULL)
  + 1
  + (SELECT count(*) FROM `category` `o`
      WHERE `o`.`project_id` = `c`.`project_id`
        AND (lower(`o`.`name`) < lower(`c`.`name`) OR (lower(`o`.`name`) = lower(`c`.`name`) AND `o`.`id` < `c`.`id`)))
FROM `category` `c`;--> statement-breakpoint
INSERT INTO `task` (`id`, `project_id`, `doc`, `title`, `maturity`, `sort_order`, `cover_image_id`, `created_at`, `updated_at`, `version`)
SELECT `s`.`section_id`, `c`.`project_id`, 1, `c`.`name`, 'idee', `s`.`ord`, `c`.`cover_image_id`, `c`.`created_at`, `c`.`updated_at`, 1
FROM `category` `c` JOIN `__cat_section` `s` ON `s`.`cat_id` = `c`.`id`;--> statement-breakpoint
UPDATE `task` SET `section_id` = (SELECT `section_id` FROM `__cat_section` WHERE `cat_id` = `task`.`category_id`)
WHERE `category_id` IS NOT NULL AND `section_id` IS NULL AND `doc` = 0;--> statement-breakpoint
UPDATE `task` SET `category_id` = NULL WHERE `category_id` IS NOT NULL;--> statement-breakpoint
DELETE FROM `category`;--> statement-breakpoint
-- Gelöschte Kategorien im Papierkorb lassen sich nicht mehr zurückholen.
DELETE FROM `trash` WHERE json_extract(`payload`, '$.kind') = 'category';--> statement-breakpoint
DROP TABLE `__cat_section`;
