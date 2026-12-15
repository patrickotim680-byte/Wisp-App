-- Optional backup address for an agent (e.g. Render) used automatically by the
-- agent-bridge function when the main endpoint is down. Same bearer token.
-- RLS unchanged: owner can read their own agents; only the edge function writes.
alter table agents add column if not exists fallback_endpoint text;
