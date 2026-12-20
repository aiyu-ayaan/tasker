-- Plan, Backlog und Releases sind eine Ansicht (Wunsch des Nutzers, 20.12.2026):
-- eine lose Aufgabe – meist eine Nebenquest – lässt sich ins Release ziehen und
-- gehört dann fest dazu, wie ein Milestone.
ALTER TABLE `task` ADD `release_id` text REFERENCES `release`(`id`) ON DELETE SET NULL;
