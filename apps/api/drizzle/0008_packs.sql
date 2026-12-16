CREATE TABLE `pack_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pack_id` text NOT NULL,
	`platform` text NOT NULL,
	`project_id` text NOT NULL,
	`slug` text NOT NULL,
	`version_id` text NOT NULL,
	`type` text NOT NULL,
	`side` text NOT NULL,
	`name` text NOT NULL,
	`version` text NOT NULL,
	`icon` text,
	`url` text,
	`file_name` text NOT NULL,
	`size` integer NOT NULL,
	`sha1` text NOT NULL,
	`sha512` text,
	`download_url` text,
	`enabled` integer DEFAULT true NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`explicit` integer NOT NULL,
	`game_versions` text NOT NULL,
	`loaders` text NOT NULL,
	`dependencies` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pack_entries_project_idx` ON `pack_entries` (`pack_id`,`platform`,`project_id`);--> statement-breakpoint
CREATE TABLE `packs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`icon` text,
	`minecraft` text NOT NULL,
	`loader` text NOT NULL,
	`loader_version` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_by` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `servers` ADD `pack_id` text REFERENCES packs(id);--> statement-breakpoint
ALTER TABLE `servers` ADD `pack_revision` integer;