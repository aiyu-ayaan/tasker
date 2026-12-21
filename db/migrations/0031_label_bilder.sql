-- Labels an Abschnitten des Designbuchs können ein Bild tragen (Wunsch des Nutzers,
-- 21.12.2026): es greift nach dem Abschnittsbild, vor dem Projekt.
ALTER TABLE `project` ADD `label_covers` text DEFAULT '{}' NOT NULL;