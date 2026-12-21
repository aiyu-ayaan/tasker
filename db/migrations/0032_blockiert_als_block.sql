-- „Blockiert“ wird nicht mehr gesetzt, sondern hängt an Blockiert-Blöcken (`!>`) in der
-- Beschreibung (Wunsch des Nutzers). Was bisher blockiert war, wird offen und bekommt oben
-- einen Block – so bleibt es blockiert, bis jemand den Grund hinschreibt oder ihn löscht.
UPDATE `task`
SET `status` = 'open',
    `desc` = '!> (warum blockiert?)' || CASE WHEN trim(`desc`) = '' THEN '' ELSE char(10) || char(10) || `desc` END,
    `version` = `version` + 1,
    `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `status` = 'blocked';--> statement-breakpoint
UPDATE `milestone`
SET `status` = 'open',
    `desc` = '!> (warum blockiert?)' || CASE WHEN trim(`desc`) = '' THEN '' ELSE char(10) || char(10) || `desc` END,
    `version` = `version` + 1,
    `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `status` = 'blocked';
