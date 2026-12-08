import type postgres from 'postgres';
import { ensureSchema, getSql } from './db';
import type { ChatRow } from './normalize';
import type { ChatStore, SyncState } from './sync';

interface StateRow {
  league_id: string;
  season: string | null;
  newest_id: string | null;
  oldest_id: string | null;
  backfill_done: boolean;
  last_synced_at: Date | null;
}

function toState(row: StateRow): SyncState {
  return {
    leagueId: String(row.league_id),
    season: row.season,
    newestId: row.newest_id === null ? null : String(row.newest_id),
    oldestId: row.oldest_id === null ? null : String(row.oldest_id),
    backfillDone: row.backfill_done,
    lastSyncedAt: row.last_synced_at,
  };
}

export const pgChatStore: ChatStore = {
  async claim(leagueId, season, { minIntervalMs, leaseMs, wantBackfill }) {
    await ensureSchema();
    const sql = getSql();
    await sql`
      insert into chat_sync_state (league_id, season) values (${leagueId}, ${season})
      on conflict (league_id) do update set season = coalesce(excluded.season, chat_sync_state.season)`;
    // One statement, so two overlapping requests can't both claim it
    const rows = await sql<StateRow[]>`
      update chat_sync_state
      set lease_until = now() + ${leaseMs} * interval '1 millisecond'
      where league_id = ${leagueId}
        and (lease_until is null or lease_until < now())
        and (
          last_synced_at is null
          or last_synced_at <= now() - ${minIntervalMs} * interval '1 millisecond'
          or (${wantBackfill} and not backfill_done)
        )
      returning league_id, season, newest_id, oldest_id, backfill_done, last_synced_at`;
    return rows.length > 0 ? toState(rows[0]) : null;
  },

  async saveMessages(rows: ChatRow[]) {
    if (rows.length === 0) return;
    const sql = getSql();
    const values = rows.map(r => ({
      message_id: r.messageId,
      league_id: r.leagueId,
      author_id: r.authorId,
      author_display_name: r.authorDisplayName,
      author_avatar: r.authorAvatar,
      author_is_bot: r.authorIsBot,
      text: r.text,
      created_at: r.createdAt,
      edited_at: r.editedAt,
      attachment: r.attachment === null ? null : sql.json(r.attachment as postgres.JSONValue),
      reactions: r.reactions === null ? null : sql.json(r.reactions),
    }));
    // Re-saving a message picks up edits and new reactions
    await sql`
      insert into chat_messages ${sql(values)}
      on conflict (message_id) do update set
        author_display_name = excluded.author_display_name,
        author_avatar = excluded.author_avatar,
        text = excluded.text,
        edited_at = excluded.edited_at,
        attachment = excluded.attachment,
        reactions = excluded.reactions`;
  },

  async updateState(leagueId, patch) {
    const sql = getSql();
    const set: Record<string, unknown> = {};
    if (patch.newestId !== undefined) set.newest_id = patch.newestId;
    if (patch.oldestId !== undefined) set.oldest_id = patch.oldestId;
    if (patch.backfillDone !== undefined) set.backfill_done = patch.backfillDone;
    if (patch.lastSyncedAt !== undefined) set.last_synced_at = patch.lastSyncedAt;
    if (Object.keys(set).length === 0) return;
    await sql`update chat_sync_state set ${sql(set)} where league_id = ${leagueId}`;
  },

  async release(leagueId) {
    await getSql()`update chat_sync_state set lease_until = null where league_id = ${leagueId}`;
  },
};
