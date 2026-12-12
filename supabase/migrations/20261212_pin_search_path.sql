-- Supabase keeps pgcrypto in the "extensions" schema; let the PIN functions find it.
create extension if not exists pgcrypto;
alter function set_two_step_pin(text) set search_path = public, extensions;
alter function verify_two_step_pin(text) set search_path = public, extensions;
alter function set_chat_lock(uuid, text) set search_path = public, extensions;
alter function verify_chat_lock(uuid, text) set search_path = public, extensions;
