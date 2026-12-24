-- Which page was opened: 'game', 'about', or 'redirect' for an iPhone or iPad sent from the
-- game to the About page. Everything recorded before this was the game.
ALTER TABLE sessions ADD COLUMN page TEXT NOT NULL DEFAULT 'game';
