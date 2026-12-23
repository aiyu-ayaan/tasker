CREATE TABLE `ai_tokens` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`answers` integer NOT NULL,
	`input` integer NOT NULL,
	`output` integer NOT NULL,
	`unknown` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`, `provider`, `model`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
