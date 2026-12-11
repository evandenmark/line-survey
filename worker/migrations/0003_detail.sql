-- What a plain answer can't hold, as JSON: the gaps a listener stepped through on a "set it yourself" clip,
-- or how often each version of a "pick the best" exchange was played.
ALTER TABLE answers ADD COLUMN detail TEXT;
