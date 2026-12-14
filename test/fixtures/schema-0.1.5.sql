-- Schema 0.1.5 of @dantol29/database, frozen for tests (the same schema as test/fixtures/schema-0.1.5.sql in
-- the olaine-database repository, generated from its src/schema.ts). All rows below are made up.
CREATE TABLE `admin_login_limits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`reset_at` integer NOT NULL
);
CREATE TABLE `articles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`excerpt` text NOT NULL,
	`date` text NOT NULL,
	`category` text NOT NULL,
	`team_id` integer,
	`image` text NOT NULL,
	`author_coach_id` integer,
	`body` text NOT NULL,
	`highlights` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`author_coach_id`) REFERENCES `coaches`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE UNIQUE INDEX `articles_slug_unique` ON `articles` (`slug`);
CREATE TABLE `club_logo_names` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`club_logo_id` integer NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`club_logo_id`) REFERENCES `club_logos`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `club_logo_names_name_unique` ON `club_logo_names` (`name`);
CREATE TABLE `club_logos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`logo_url` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `club_pages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`slug` text NOT NULL,
	`description` text NOT NULL,
	`body` text NOT NULL,
	`images` text,
	`display_order` integer DEFAULT 0 NOT NULL,
	`is_published` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE UNIQUE INDEX `club_pages_slug_unique` ON `club_pages` (`slug`);
CREATE TABLE `coach_teams` (
	`coach_id` integer NOT NULL,
	`team_id` integer NOT NULL,
	PRIMARY KEY(`coach_id`, `team_id`),
	FOREIGN KEY (`coach_id`) REFERENCES `coaches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `coaches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`position` text NOT NULL,
	`license` text NOT NULL,
	`authority` text NOT NULL,
	`photo_url` text,
	`created_at` integer NOT NULL
);
CREATE TABLE `cron_job_statuses` (
	`job` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`last_success_at` integer,
	`imported_count` integer DEFAULT 0 NOT NULL,
	`needs_review_count` integer DEFAULT 0 NOT NULL,
	`message` text,
	`last_email_error` text
);
CREATE TABLE `event_teams` (
	`event_id` integer NOT NULL,
	`team_id` integer NOT NULL,
	PRIMARY KEY(`event_id`, `team_id`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `event_teams_team_id` ON `event_teams` (`team_id`);
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`title` text NOT NULL,
	`date` text NOT NULL,
	`start_time` text NOT NULL,
	`end_date` text,
	`end_time` text NOT NULL,
	`location` text NOT NULL,
	`notes` text,
	`description` text,
	`image` text,
	`gallery` text,
	`created_at` integer NOT NULL
);
CREATE TABLE `games` (
	`league_source_id` integer,
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_id` integer NOT NULL,
	`home_team` text NOT NULL,
	`away_team` text NOT NULL,
	`home_score` integer,
	`away_score` integer,
	`date` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`location` text NOT NULL,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`league` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`league_source_id`) REFERENCES `league_sources`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `games_league_source_id` ON `games` (`league_source_id`);
CREATE TABLE `league_sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_id` integer NOT NULL,
	`label` text NOT NULL,
	`logo_url` text,
	`is_main_league` integer DEFAULT false NOT NULL,
	`url` text NOT NULL,
	`standings_url` text,
	`top_scorers_url` text,
	`display_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `partners` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`logo_url` text NOT NULL,
	`logo_width` integer NOT NULL,
	`logo_height` integer NOT NULL,
	`size` text DEFAULT 'lg' NOT NULL,
	`needs_white` integer DEFAULT false NOT NULL,
	`website_url` text,
	`created_at` integer NOT NULL
);
CREATE TABLE `player_teams` (
	`player_id` integer NOT NULL,
	`team_id` integer NOT NULL,
	`goals` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`player_id`, `team_id`),
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `players` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`birthdate` text NOT NULL,
	`photo_url` text,
	`position` text,
	`nationality` text DEFAULT 'LV' NOT NULL,
	`number` integer,
	`created_at` integer NOT NULL
);
CREATE TABLE `poll_options` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`poll_id` integer NOT NULL,
	`label` text NOT NULL,
	`votes` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`poll_id`) REFERENCES `polls`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `polls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`question` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE TABLE `site_settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`legal_name` text NOT NULL,
	`legal_address` text NOT NULL,
	`reg_nr` text NOT NULL,
	`bank_name` text NOT NULL,
	`bank_account` text NOT NULL,
	`bank_code` text NOT NULL,
	`stadium_address` text NOT NULL,
	`phone` text NOT NULL,
	`email` text NOT NULL,
	`header_tv_name` text DEFAULT 'FKOLAINE TV' NOT NULL,
	`header_tv_url` text DEFAULT 'https://www.youtube.com/c/avanakeks/videos' NOT NULL,
	`header_join_name` text DEFAULT 'Pievienojies' NOT NULL,
	`header_join_url` text DEFAULT '#pievienojies' NOT NULL,
	`header_federation_name` text DEFAULT 'Federācija' NOT NULL,
	`header_federation_url` text DEFAULT 'https://lff.lv/' NOT NULL,
	`sakumlapas_atteli` text,
	`updated_at` integer NOT NULL
);
CREATE TABLE `teams` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`group_photo_url` text,
	`is_main` integer DEFAULT false NOT NULL,
	`is_futsal` integer DEFAULT false NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
CREATE UNIQUE INDEX `teams_name_unique` ON `teams` (`name`);
CREATE UNIQUE INDEX `teams_one_main` ON `teams` (`is_main`) WHERE "teams"."is_main" = 1;
CREATE TABLE `training_coaches` (
	`training_id` integer NOT NULL,
	`coach_id` integer NOT NULL,
	PRIMARY KEY(`training_id`, `coach_id`),
	FOREIGN KEY (`training_id`) REFERENCES `trainings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`coach_id`) REFERENCES `coaches`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `training_locations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE UNIQUE INDEX `training_locations_name_unique` ON `training_locations` (`name`);
CREATE TABLE `training_teams` (
	`training_id` integer NOT NULL,
	`team_id` integer NOT NULL,
	PRIMARY KEY(`training_id`, `team_id`),
	FOREIGN KEY (`training_id`) REFERENCES `trainings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `training_teams_team_id` ON `training_teams` (`team_id`);
CREATE TABLE `trainings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`location` text NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL
);
INSERT INTO `teams` (`id`, `name`, `is_main`, `is_futsal`, `sort`, `created_at`) VALUES (1, 'Example First Team', 1, 0, 0, 1767225600000), (2, 'Example U15', 0, 0, 1, 1767225600000);
INSERT INTO `players` (`id`, `name`, `birthdate`, `nationality`, `created_at`) VALUES (1, 'Example Forward', '2000-01-01', 'LV', 1767225600000), (2, 'Example Keeper', '2011-05-01', 'LV', 1767225600000);
INSERT INTO `player_teams` (`player_id`, `team_id`, `goals`) VALUES (1, 1, 3), (2, 2, 0);
INSERT INTO `league_sources` (`id`, `team_id`, `label`, `url`, `created_at`) VALUES (1, 1, 'Example League', 'https://lff.lv/example-league', 1767225600000);
INSERT INTO `games` (`id`, `league_source_id`, `team_id`, `home_team`, `away_team`, `home_score`, `away_score`, `date`, `start_time`, `end_time`, `location`, `source`, `league`, `created_at`) VALUES
  (1, 1, 1, 'Example First Team', 'Example Visitors', 2, 1, '2026-11-01', '12:00', '13:45', 'Example Stadium', 'lff', 'Example League', 1767225600000),
  (2, NULL, 2, 'Example U15', 'Example Friends', NULL, NULL, '2026-11-08', '10:00', '11:30', 'Example Hall', 'manual', NULL, 1767225600000);
INSERT INTO `club_logos` (`id`, `logo_url`, `created_at`) VALUES (1, 'https://lff.lv/files/images_comet/example.png', 1767225600000), (2, '/uploads/logos/example.png', 1767225600000);
INSERT INTO `club_logo_names` (`id`, `club_logo_id`, `name`) VALUES (1, 1, 'Example Visitors'), (2, 2, 'Example Friends');
INSERT INTO `cron_job_statuses` (`job`, `status`, `started_at`, `finished_at`, `last_success_at`, `imported_count`, `needs_review_count`) VALUES ('sync-fixtures', 'ok', 1767225600000, 1767225660000, 1767225660000, 1, 0);
INSERT INTO `admin_login_limits` (`key`, `count`, `reset_at`) VALUES ('ip:example', 1, 1767226200000);
