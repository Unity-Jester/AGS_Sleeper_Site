import postgres from 'postgres';

// One small pool per server instance. Works with Neon's pooled connection
// string (what the Vercel integration puts in DATABASE_URL) and with any
// plain Postgres, e.g. a local one for development.
let client: postgres.Sql | null = null;
let schemaReady: Promise<void> | null = null;

// Connection-string options that only libpq understands. postgres.js would
// send them to the server as session settings, which Postgres rejects
// ("unrecognized configuration parameter"). Neon's strings include
// channel_binding=require.
const LIBPQ_ONLY_PARAMS = ['channel_binding', 'gssencmode', 'sslcert', 'sslkey', 'sslcrl', 'requiressl', 'krbsrvname'];

export function cleanDatabaseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    for (const key of LIBPQ_ONLY_PARAMS) url.searchParams.delete(key);
    return url.toString();
  } catch {
    return raw;
  }
}

export function databaseConfigured(): boolean {
  return !!process.env.DATABASE_URL?.trim();
}

export function getSql(): postgres.Sql {
  if (client) return client;
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) throw new Error('DATABASE_URL is not set');
  client = postgres(cleanDatabaseUrl(raw), {
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
    // Poolers (Neon's included) run in transaction mode, where named
    // prepared statements can't be relied on across queries
    prepare: false,
    onnotice: () => {},
  });
  return client;
}

// For scripts and tests: close the pool so the process can exit
export async function closeSql(): Promise<void> {
  if (!client) return;
  const c = client;
  client = null;
  schemaReady = null;
  await c.end({ timeout: 5 });
}

// Created on first use, so there's no separate migration step. Every
// statement is idempotent.
export function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    const sql = getSql();
    schemaReady = (async () => {
      await sql`
        create table if not exists chat_messages (
          message_id bigint primary key,
          league_id bigint not null,
          author_id bigint,
          author_display_name text,
          author_avatar text,
          author_is_bot boolean not null default false,
          text text,
          created_at timestamptz not null,
          edited_at timestamptz,
          attachment jsonb,
          reactions jsonb,
          search tsvector generated always as (to_tsvector('english', coalesce(text, ''))) stored
        )`;
      await sql`create index if not exists chat_messages_search_idx on chat_messages using gin (search)`;
      await sql`create index if not exists chat_messages_league_created_idx on chat_messages (league_id, created_at desc, message_id desc)`;
      await sql`create index if not exists chat_messages_author_created_idx on chat_messages (author_id, created_at desc)`;
      await sql`
        create table if not exists chat_sync_state (
          league_id bigint primary key,
          season text,
          newest_id bigint,
          oldest_id bigint,
          backfill_done boolean not null default false,
          last_synced_at timestamptz,
          lease_until timestamptz
        )`;
      // League settings history: the latest snapshot per league, and every
      // difference found between snapshots (see settingsHistory.ts)
      await sql`
        create table if not exists league_settings_snapshots (
          league_id bigint primary key,
          settings jsonb not null,
          first_checked_at timestamptz not null,
          checked_at timestamptz not null
        )`;
      await sql`
        create table if not exists league_settings_changes (
          id bigserial primary key,
          league_id bigint not null,
          setting text not null,
          old_value jsonb,
          new_value jsonb,
          changed_after timestamptz not null,
          detected_at timestamptz not null
        )`;
      await sql`create index if not exists league_settings_changes_league_idx on league_settings_changes (league_id, detected_at desc)`;
    })().catch(error => {
      schemaReady = null; // let the next call try again
      throw error;
    });
  }
  return schemaReady;
}
