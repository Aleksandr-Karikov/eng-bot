CREATE TABLE `phrase_recalls` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`word_id` integer NOT NULL,
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`prompt` text NOT NULL,
	`outcome` text,
	`shown_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`word_id`) REFERENCES `words`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `phrase_recalls_user_day_idx` ON `phrase_recalls` (`user_id`,`day`);--> statement-breakpoint
ALTER TABLE `words` ADD `recall_group` text;