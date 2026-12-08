import type { SleeperChatMessage } from './normalize';

// Sleeper's chat isn't in its public API: it lives behind the GraphQL
// endpoint the app uses, which needs a signed-in user's token. The token is
// sent as the raw Authorization header (no "Bearer" prefix) and only ever
// read on the server.
const GRAPHQL_URL = 'https://sleeper.com/graphql';

// Sleeper sits behind Cloudflare, which rejects some default client
// user-agents outright (Python's, for one). Send a plain one.
const USER_AGENT = 'Mozilla/5.0 (compatible; DynastyLeagueHub/1.0)';

const MESSAGES_QUERY = `query messages($parent_id: Snowflake!, $before: Snowflake) {
  messages(parent_id: $parent_id, before: $before) {
    message_id
    author_id
    author_display_name
    author_avatar
    author_is_bot
    text
    created
    edited
    attachment
    reactions
  }
}`;

export class ChatTokenError extends Error {}

export function getSleeperToken(): string | null {
  const token = process.env.SLEEPER_TOKEN?.trim();
  return token ? token : null;
}

// When the token stops working (it's a JWT with an expiry date). Read
// without verifying: it's only used to warn ahead of time.
export function tokenExpiry(token: string): Date | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return typeof payload.exp === 'number' ? new Date(payload.exp * 1000) : null;
  } catch {
    return null;
  }
}

export type FetchMessagesPage = (leagueId: string, before?: string) => Promise<SleeperChatMessage[]>;

// One page of a league's chat, newest first: the latest messages, or those
// up to and including `before` (Sleeper's cursor is inclusive). Pages hold
// 50 messages; an empty page means there is nothing older.
export const fetchMessagesPage: FetchMessagesPage = async (leagueId, before) => {
  const token = getSleeperToken();
  if (!token) throw new ChatTokenError('SLEEPER_TOKEN is not set');

  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token,
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({
      operationName: 'messages',
      query: MESSAGES_QUERY,
      variables: { parent_id: leagueId, before: before ?? null },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status === 401 || response.status === 403) {
    const body = await response.text().catch(() => '');
    throw new ChatTokenError(
      `Sleeper refused the request (${response.status}${body.startsWith('error code') ? `, ${body.trim()}` : ''})`
    );
  }
  if (!response.ok) {
    throw new Error(`Sleeper chat error: ${response.status} ${response.statusText}`);
  }

  const json = (await response.json()) as {
    data?: { messages?: SleeperChatMessage[] | null };
    errors?: { message: string }[];
  };
  if (json.errors?.length) {
    const message = json.errors.map(e => e.message).join('; ');
    if (/auth|token|permission|unauthori[sz]ed|forbidden/i.test(message)) throw new ChatTokenError(message);
    throw new Error(`Sleeper chat error: ${message}`);
  }
  return json.data?.messages ?? [];
};
