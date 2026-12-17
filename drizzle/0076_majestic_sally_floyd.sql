CREATE TABLE `practice_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`card_id` integer,
	`skill` text NOT NULL,
	`kind` text NOT NULL,
	`outcome` text NOT NULL,
	`seconds` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `practice_user_time_idx` ON `practice_events` (`user_id`,`created_at`);