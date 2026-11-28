CREATE TABLE `translation_mistakes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`direction` text NOT NULL,
	`key` text NOT NULL,
	`wrong` text NOT NULL,
	`right` text NOT NULL,
	`category` text NOT NULL,
	`source` text NOT NULL,
	`prompts` text DEFAULT '[]' NOT NULL,
	`streak` integer DEFAULT 0 NOT NULL,
	`due_at` integer NOT NULL,
	`exercise_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `translation_mistakes_user_pair_idx` ON `translation_mistakes` (`user_id`,`direction`,`key`);--> statement-breakpoint
CREATE INDEX `translation_mistakes_user_due_idx` ON `translation_mistakes` (`user_id`,`direction`,`due_at`);