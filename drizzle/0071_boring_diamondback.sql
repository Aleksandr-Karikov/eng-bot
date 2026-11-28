CREATE TABLE `translation_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`correct` integer NOT NULL,
	`reviewed_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `translation_attempts_user_time_idx` ON `translation_attempts` (`user_id`,`reviewed_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `share_progress` integer DEFAULT false NOT NULL;