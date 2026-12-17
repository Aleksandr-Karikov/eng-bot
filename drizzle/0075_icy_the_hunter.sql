ALTER TABLE `translation_attempts` ADD `direction` text;--> statement-breakpoint
ALTER TABLE `translation_attempts` ADD `difficulty` integer;--> statement-breakpoint
CREATE INDEX `translation_attempts_user_direction_idx` ON `translation_attempts` (`user_id`,`direction`,`id`);