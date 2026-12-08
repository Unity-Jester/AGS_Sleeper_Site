import { describe, it, expect } from 'vitest';
import { compareIds, decodeEntities, maxId, minId, slimAttachment, toChatRow, type SleeperChatMessage } from '../chat/normalize';
import { highlightSubstring, likePattern, HIGHLIGHT_START as S, HIGHLIGHT_END as E } from '../chat/search';
import { cleanDatabaseUrl } from '../chat/db';
import { tokenExpiry } from '../chat/sleeperChat';

describe('decodeEntities', () => {
  it('decodes the escapes Sleeper stores chat text with', () => {
    expect(decodeEntities('didn&#39;t')).toBe("didn't");
    expect(decodeEntities('Ace &amp; Gary')).toBe('Ace & Gary');
    expect(decodeEntities('&lt;3 &quot;hi&quot; &#x1F602;')).toBe('<3 "hi" 😂');
  });

  it('leaves unknown or malformed entities alone', () => {
    expect(decodeEntities('&bogus; & &#99999999;')).toBe('&bogus; & &#99999999;');
  });

  it('decodes only once', () => {
    expect(decodeEntities('&amp;amp;')).toBe('&amp;');
  });
});

describe('slimAttachment', () => {
  it('keeps just the media URL and size of a photo', () => {
    expect(
      slimAttachment({
        type: 'photo',
        data: { url: 'https://sleepercdn.com/uploads/a.png', url_original: 'x', width: '400', height: '300', pre_optimized: 'true' },
      })
    ).toEqual({ type: 'photo', url: 'https://sleepercdn.com/uploads/a.png', width: 400, height: 300 });
  });

  it('drops media URLs on hosts Sleeper does not use', () => {
    expect(slimAttachment({ type: 'photo', data: { url: 'https://evil.example/a.png' } })).toEqual({ type: 'photo' });
    expect(slimAttachment({ type: 'photo', data: { url: 'javascript:alert(1)' } })).toEqual({ type: 'photo' });
  });

  it('keeps the quoted message of a reply, decoded', () => {
    expect(
      slimAttachment({ type: 'reply', data: { messageId: '123', displayName: 'Bob', text: 'it&#39;s on' } })
    ).toEqual({ type: 'reply', messageId: '123', displayName: 'Bob', text: "it's on" });
  });

  it('keeps a poll prompt and its choices in order', () => {
    expect(
      slimAttachment({
        type: 'poll',
        data: { prompt: 'Rule change?', choices: { b: 'No', a: 'Yes' }, choices_order: ['a', 'b'] },
      })
    ).toEqual({ type: 'poll', prompt: 'Rule change?', choices: ['Yes', 'No'] });
  });

  it('reduces bulky bot attachments to their type', () => {
    expect(slimAttachment({ type: 'transactions', data: [{ huge: 'payload' }] })).toEqual({ type: 'transactions' });
  });

  it('handles a missing attachment', () => {
    expect(slimAttachment(null)).toBeNull();
    expect(slimAttachment({})).toBeNull();
  });
});

describe('toChatRow', () => {
  const base: SleeperChatMessage = {
    message_id: '1436049808878997504',
    author_id: '42',
    author_display_name: 'Joe',
    author_avatar: null,
    author_is_bot: false,
    text: 'same &amp; more',
    created: 1796743464254,
    edited: null,
    attachment: null,
    reactions: {},
  };

  it('maps a message to a row', () => {
    const row = toChatRow(base, '99');
    expect(row).toMatchObject({ messageId: base.message_id, leagueId: '99', text: 'same & more', authorIsBot: false, reactions: null });
    expect(row.createdAt.getTime()).toBe(1796743464254);
  });

  it('stores blank text as null', () => {
    expect(toChatRow({ ...base, text: '   ' }, '99').text).toBeNull();
  });
});

describe('snowflake ids', () => {
  it('compares beyond the precision of JS numbers', () => {
    // These two differ only past 2^53, so Number() would call them equal
    expect(compareIds('1436049808878997504', '1436049808878997505')).toBe(-1);
    expect(minId(['1436049808878997505', '1436049808878997504'])).toBe('1436049808878997504');
    expect(maxId(['9', '10'])).toBe('10');
  });
});

describe('search helpers', () => {
  it('highlights every case-insensitive occurrence', () => {
    expect(highlightSubstring('Jeff and JEFFERSON', 'jeff')).toBe(`${S}Jeff${E} and ${S}JEFF${E}ERSON`);
  });

  it('escapes LIKE wildcards', () => {
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });
});

describe('cleanDatabaseUrl', () => {
  it('drops libpq-only options from Neon connection strings', () => {
    const url = cleanDatabaseUrl('postgresql://u:p@ep-x-pooler.neon.tech/neondb?sslmode=require&channel_binding=require');
    expect(url).toBe('postgresql://u:p@ep-x-pooler.neon.tech/neondb?sslmode=require');
  });
});

describe('tokenExpiry', () => {
  it('reads a JWT exp claim', () => {
    const payload = Buffer.from(JSON.stringify({ exp: 1800000000 })).toString('base64url');
    expect(tokenExpiry(`x.${payload}.y`)?.toISOString()).toBe('2027-01-15T08:00:00.000Z');
  });

  it('returns null for a token it cannot read', () => {
    expect(tokenExpiry('not-a-jwt')).toBeNull();
  });
});
