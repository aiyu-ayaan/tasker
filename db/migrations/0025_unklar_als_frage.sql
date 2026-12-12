-- „Unklar“ wird nicht mehr gesetzt, sondern hängt an offenen Fragen (`- ?`) in der
-- Beschreibung (Wunsch des Nutzers). Was bisher unklar war, wird offen und bekommt oben
-- eine Frage – so bleibt es unklar, bis jemand sie hinschreibt oder löscht.
UPDATE `task`
SET `status` = 'open',
    `desc` = '- ? (was ist unklar?)' || CASE WHEN trim(`desc`) = '' THEN '' ELSE char(10) || char(10) || `desc` END,
    `version` = `version` + 1,
    `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `status` = 'unclear';--> statement-breakpoint
UPDATE `milestone`
SET `status` = 'open',
    `desc` = '- ? (was ist unklar?)' || CASE WHEN trim(`desc`) = '' THEN '' ELSE char(10) || char(10) || `desc` END,
    `version` = `version` + 1,
    `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `status` = 'unclear';
