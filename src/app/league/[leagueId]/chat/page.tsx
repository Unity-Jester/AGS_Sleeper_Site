import Link from 'next/link';
import ErrorState from '@/components/ErrorState';
import ChatMessage from '@/components/chat/ChatMessage';
import ArchiveImporter from '@/components/chat/ArchiveImporter';
import SettingsHistoryPanel from '@/components/chat/SettingsHistoryPanel';
import { getLeague } from '@/lib/sleeper';
import { chatSetupMissing, getChatSeasons } from '@/lib/chat/leagues';
import { catchUpLatest } from '@/lib/chat/service';
import {
  getArchiveStatus,
  getChatAuthors,
  getSystemPostCounts,
  getMessageContext,
  searchChat,
  type ChatSearchResult,
  type ChatSort,
} from '@/lib/chat/search';
import { getSleeperToken, tokenExpiry } from '@/lib/chat/sleeperChat';
import { SHOW_OPTIONS, parseShow, type ChatShow, type SystemCategory } from '@/lib/chat/systemPosts';
import type { SyncLeagueResult } from '@/lib/chat/sync';
import { checkLeagueSettings, getSeasonDiffs, getSettingsHistory, type SeasonDiff, type SettingsHistory } from '@/lib/chat/settingsHistory';

// Every request reads the database (and may pull new messages from Sleeper)
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const PAGE_SIZE = 50;
const SORTS: { value: ChatSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'relevance', label: 'Best match' },
];

interface ChatPageProps {
  params: { leagueId: string };
  searchParams: Record<string, string | string[] | undefined>;
}

function param(searchParams: ChatPageProps['searchParams'], key: string): string {
  const value = searchParams[key];
  return (Array.isArray(value) ? value[0] : value ?? '').trim();
}

const isId = (value: string) => /^\d{1,20}$/.test(value);

const monthYear = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export default async function ChatPage({ params, searchParams }: ChatPageProps) {
  const { leagueId } = params;
  const base = `/league/${leagueId}/chat`;

  const missing = chatSetupMissing();
  if (missing.length > 0) {
    return (
      <ErrorState
        title="Chat Search Isn't Set Up"
        detail={`This site still needs ${missing.join(', ')} before it can archive the league chat. See the README for setup.`}
        transient={false}
        action={{ href: `/league/${leagueId}`, label: 'Back to Dashboard' }}
      />
    );
  }

  let seasons;
  let league;
  try {
    [seasons, league] = await Promise.all([getChatSeasons(leagueId), getLeague(leagueId)]);
  } catch {
    return <ErrorState title="Error Loading League" detail="Could not load this league from Sleeper." />;
  }
  if (!seasons) {
    return (
      <ErrorState
        title="Chat Search Isn't Available Here"
        detail="This site only archives the chat of its own league."
        transient={false}
        action={{ href: `/league/${leagueId}`, label: 'Back to Dashboard' }}
      />
    );
  }

  // Read the query
  const query = param(searchParams, 'q').slice(0, 200);
  const authorParam = param(searchParams, 'author');
  const authorId = isId(authorParam) ? authorParam : '';
  const seasonParam = param(searchParams, 'season');
  const seasonLeagueId = seasons.some(s => s.leagueId === seasonParam) ? seasonParam : '';
  const sortParam = param(searchParams, 'sort') as ChatSort;
  const sort: ChatSort = SORTS.some(s => s.value === sortParam) ? sortParam : 'newest';
  // What kinds of post to show (old links used bots=1 for "everything")
  const show = parseShow(param(searchParams, 'show'), param(searchParams, 'bots') === '1');
  const partial = param(searchParams, 'match') === 'partial';
  const page = Math.min(Math.max(parseInt(param(searchParams, 'page'), 10) || 1, 1), 2000);
  const aroundParam = param(searchParams, 'around');
  const around = isId(aroundParam) ? aroundParam : '';

  // The page's own state as a URL, with some values changed
  const href = (changes: Record<string, string | number | null>) => {
    const values: Record<string, string> = {
      q: query,
      author: authorId,
      season: seasonLeagueId,
      sort: sort === 'newest' ? '' : sort,
      show: show === 'members' ? '' : show,
      match: partial ? 'partial' : '',
      page: page > 1 ? String(page) : '',
      around,
    };
    for (const [key, value] of Object.entries(changes)) values[key] = value === null ? '' : String(value);
    const qs = new URLSearchParams(Object.entries(values).filter(([, v]) => v !== '')).toString();
    return qs ? `${base}?${qs}` : base;
  };
  const contextHref = (messageId: string) => `${href({ around: messageId })}#m${messageId}`;

  // First pull in the newest messages (at most every couple of minutes) and
  // check the league's settings for changes (at most every 10 minutes)
  let catchUp: SyncLeagueResult | undefined;
  const [catchUpResult, settingsCheck] = await Promise.allSettled([
    catchUpLatest(seasons),
    checkLeagueSettings(seasons[0].leagueId, { minIntervalMs: 10 * 60_000 }),
  ]);
  if (catchUpResult.status === 'fulfilled') [catchUp] = catchUpResult.value;
  else console.error('Chat catch-up failed:', catchUpResult.reason);
  if (settingsCheck.status === 'rejected') console.error('Settings check failed:', settingsCheck.reason);

  const leagueIds = seasons.map(s => s.leagueId);
  const seasonOf = new Map(seasons.map(s => [s.leagueId, s.season]));

  let status, authors, systemCounts, results: ChatSearchResult | null = null, context;
  try {
    [status, authors, systemCounts, results, context] = await Promise.all([
      getArchiveStatus(leagueIds),
      getChatAuthors(leagueIds),
      getSystemPostCounts(seasonLeagueId ? [seasonLeagueId] : leagueIds),
      around
        ? Promise.resolve(null)
        : searchChat({
            leagueIds,
            query,
            authorId: authorId || undefined,
            seasonLeagueId: seasonLeagueId || undefined,
            sort,
            // Picking someone shows all their posts, sys's included
            show: authorId && show === 'members' ? 'all' : show,
            partial,
            page,
            pageSize: PAGE_SIZE,
          }),
      around ? getMessageContext(leagueIds, around) : Promise.resolve(null),
    ]);
  } catch (error) {
    console.error('Chat search failed:', error);
    return (
      <ErrorState
        title="Chat Search Is Unavailable"
        detail="The chat archive couldn't be reached. This is usually a temporary database problem."
        transient={false}
        action={{ href: href({}), label: 'Try Again' }}
      />
    );
  }

  // The Settings changes view also shows settings history
  let settingsHistory: SettingsHistory | null = null;
  let seasonDiffs: SeasonDiff[] = [];
  if (show === 'settings' && !around) {
    try {
      [settingsHistory, seasonDiffs] = await Promise.all([getSettingsHistory(leagueIds), getSeasonDiffs(seasons[0].leagueId)]);
    } catch (error) {
      console.error('Settings history failed:', error);
    }
  }

  const totalMessages = status.reduce((n, s) => n + s.messages, 0);
  const importing = status.some(s => !s.backfillDone);
  const firstAt = status.map(s => s.firstAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  const token = getSleeperToken();
  const expires = token ? tokenExpiry(token) : null;
  const expiresSoon = expires && expires.getTime() - Date.now() < 30 * 24 * 3600 * 1000;
  const authorName = authors.find(a => a.authorId === authorId)?.name;
  const totalPages = results ? Math.max(1, Math.ceil(results.total / PAGE_SIZE)) : 1;
  const searching = !!(query || authorId || seasonLeagueId || show !== 'members');
  const systemTotal = Object.values(systemCounts).reduce((n, c) => n + c, 0);
  const showCount = (value: ChatShow): number | null =>
    value === 'system' ? systemTotal : value === 'members' || value === 'all' ? null : systemCounts[value as SystemCategory];
  const showLabel = SHOW_OPTIONS.find(o => o.value === show)!.label.replace(/^System( posts)?: /, '');
  const QUICK_VIEWS: { value: ChatShow; label: string }[] = [
    { value: 'settings', label: 'Settings changes' },
    { value: 'commissioner', label: 'Commissioner & league changes' },
    { value: 'system', label: 'All system posts' },
    { value: 'transactions', label: 'Transactions' },
    { value: 'trade-block', label: 'Trade block' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.2em] text-gold-500 mb-2">League Chat</p>
        <h1 className="text-3xl text-white">On the Record</h1>
        <p className="text-gray-400 mt-1">
          {league.name} &middot; {totalMessages.toLocaleString()} messages
          {firstAt ? ` since ${monthYear(firstAt)}` : ''}
          {importing ? ' so far' : ', all searchable'}
          {' '}&middot;{' '}
          <Link href={`${base}/people`} className="text-gold-500/80 hover:text-gold-400 whitespace-nowrap">
            Messages by member per season →
          </Link>
        </p>
        <div className="keyline mt-4" />
      </div>

      {importing && (
        <div className="panel p-4 border-gold-500/20 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
          <p className="text-sm text-gray-300">
            <span className="text-gold-400 font-medium">Importing chat history.</span> Older seasons are still being
            copied from Sleeper, so searches cover what&apos;s imported so far.
          </p>
          <ArchiveImporter />
        </div>
      )}

      {(catchUp?.error || expiresSoon) && (
        <p className="text-xs text-yellow-500/80">
          {catchUp?.error
            ? "Couldn't fetch the newest messages from Sleeper just now; results may be a few minutes behind."
            : `The Sleeper login this archive uses expires ${expires!.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}; new messages stop arriving after that until it's renewed.`}
        </p>
      )}

      {/* Search form: a plain GET form, so it works before any JS loads */}
      {/* Keyed on the filters: links that change them (quick views, "include
          system posts?") update the page without a reload, and the form's
          default values only apply when it mounts */}
      <form key={href({ page: null, around: null, match: null })} action={base} method="get" className="panel p-4 space-y-3" role="search">
        <div className="flex gap-2">
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder='Search the chat: words, "exact phrase", -exclude'
            aria-label="Search the chat"
            maxLength={200}
            className="flex-1 min-w-0 rounded-lg bg-sleeper-dark border border-white/[0.1] px-3 py-2 text-white placeholder-gray-500 focus:outline-none focus:border-gold-500/60"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-sleeper-accent text-sleeper-dark font-medium hover:bg-sleeper-accent/80 transition-colors"
          >
            Search
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <select
            name="author"
            defaultValue={authorId}
            aria-label="Who posted"
            className="rounded-md bg-sleeper-dark border border-white/[0.1] px-2 py-1.5 text-gray-200"
          >
            <option value="">Everyone</option>
            {authors.map(a => (
              <option key={a.authorId} value={a.authorId}>
                {a.isBot ? `${a.name} (Sleeper system posts, ${a.messages.toLocaleString()})` : `${a.name} (${a.messages.toLocaleString()})`}
              </option>
            ))}
          </select>
          <select
            name="season"
            defaultValue={seasonLeagueId}
            aria-label="Season"
            className="rounded-md bg-sleeper-dark border border-white/[0.1] px-2 py-1.5 text-gray-200"
          >
            <option value="">All seasons</option>
            {seasons.map(s => (
              <option key={s.leagueId} value={s.leagueId}>
                {s.season} season
              </option>
            ))}
          </select>
          <select
            name="sort"
            defaultValue={sort}
            aria-label="Sort"
            className="rounded-md bg-sleeper-dark border border-white/[0.1] px-2 py-1.5 text-gray-200"
          >
            {SORTS.map(s => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            name="show"
            defaultValue={show}
            aria-label="Show"
            className="rounded-md bg-sleeper-dark border border-white/[0.1] px-2 py-1.5 text-gray-200"
          >
            {SHOW_OPTIONS.map(o => {
              const count = showCount(o.value);
              return (
                <option key={o.value} value={o.value}>
                  {o.label}
                  {count !== null ? ` (${count.toLocaleString()})` : ''}
                </option>
              );
            })}
          </select>
          {searching && (
            <Link href={base} className="text-gray-500 hover:text-gray-300 ml-auto">
              Clear
            </Link>
          )}
        </div>
        {/* One-click views of Sleeper's system posts */}
        <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
          <span className="text-gray-500">Quick views:</span>
          {QUICK_VIEWS.map(v => (
            <Link
              key={v.value}
              href={`${base}?${new URLSearchParams({ show: v.value, ...(seasonLeagueId ? { season: seasonLeagueId } : {}) })}`}
              className={
                show === v.value && !query && !authorId
                  ? 'px-2.5 py-1 rounded-full bg-sleeper-accent text-sleeper-dark font-medium'
                  : 'px-2.5 py-1 rounded-full border border-white/[0.1] text-gray-300 hover:text-white hover:border-gold-500/40'
              }
            >
              {v.label} <span className="opacity-60">{showCount(v.value)?.toLocaleString()}</span>
            </Link>
          ))}
        </div>
      </form>

      {settingsHistory && <SettingsHistoryPanel history={settingsHistory} seasonDiffs={seasonDiffs} />}

      {around ? (
        context ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-white">
                Conversation &middot; {seasonOf.get(context.target.leagueId)} season
              </h2>
              <Link href={href({ around: null })} className="text-sm text-gold-500/80 hover:text-gold-400">
                ← Back to {searching ? 'results' : 'latest'}
              </Link>
            </div>
            <div className="panel divide-y divide-white/[0.04] py-1">
              {context.moreBefore && (
                <Link
                  href={contextHref(context.messages[0].messageId)}
                  className="block text-center text-sm text-gray-500 hover:text-gray-300 py-2"
                >
                  ↑ Earlier messages
                </Link>
              )}
              {context.messages.map(m => (
                <ChatMessage
                  key={m.messageId}
                  message={m}
                  contextHref={contextHref}
                  showContextLink={false}
                  focused={m.messageId === around}
                />
              ))}
              {context.moreAfter && (
                <Link
                  href={contextHref(context.messages[context.messages.length - 1].messageId)}
                  className="block text-center text-sm text-gray-500 hover:text-gray-300 py-2"
                >
                  ↓ Later messages
                </Link>
              )}
            </div>
          </section>
        ) : (
          <div className="panel p-6 text-center text-gray-400">
            That message isn&apos;t in the archive.{' '}
            <Link href={href({ around: null })} className="text-gold-400 hover:underline">
              Back
            </Link>
          </div>
        )
      ) : (
        results && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold text-white">
                {results.mode === 'browse'
                  ? `${
                      authorName
                        ? `Messages from ${authorName}`
                        : show !== 'members' && show !== 'all'
                          ? showLabel.charAt(0).toUpperCase() + showLabel.slice(1)
                          : sort === 'oldest'
                            ? 'Earliest messages'
                            : 'Latest messages'
                    }${
                      seasonLeagueId ? ` · ${seasonOf.get(seasonLeagueId)} season` : ''
                    }`
                  : results.total > 0 || page === 1
                    ? `${results.total.toLocaleString()} message${results.total === 1 ? '' : 's'} matching “${query}”`
                    : `Results for “${query}”`}
              </h2>
              {results.total > 0 && (
                <span className="text-xs text-gray-500">
                  {results.mode === 'browse' && `${results.total.toLocaleString()} messages · `}
                  Page {page} of {totalPages.toLocaleString()}
                </span>
              )}
            </div>
            {results.mode === 'partial' && results.total > 0 && (
              <p className="text-xs text-gray-500">
                No whole-word matches, so these are messages containing “{query}” anywhere.
              </p>
            )}

            {results.messages.length === 0 ? (
              <div className="panel p-8 text-center text-gray-400">
                {page > 1 ? (
                  <>
                    There are no more results.{' '}
                    <Link href={href({ page: null })} className="text-gold-400 hover:underline">
                      Back to page 1
                    </Link>
                  </>
                ) : query ? (
                  `Nothing in the chat matches “${query}”.`
                ) : (
                  'No messages here yet.'
                )}
                {show === 'members' && query && page === 1 && (
                  <>
                    {' '}
                    <Link href={href({ show: 'all', page: null, match: null })} className="text-gold-400 hover:underline">
                      Include system posts?
                    </Link>
                  </>
                )}
              </div>
            ) : (
              <div className="panel divide-y divide-white/[0.04] py-1">
                {results.messages.map(m => (
                  <ChatMessage
                    key={m.messageId}
                    message={m}
                    season={seasonLeagueId ? null : seasonOf.get(m.leagueId)}
                    contextHref={contextHref}
                  />
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <nav className="flex items-center justify-center gap-4 text-sm" aria-label="Pages">
                {page > 1 ? (
                  <Link
                    href={href({ page: page - 1 > 1 ? page - 1 : null, match: results.mode === 'partial' ? 'partial' : null })}
                    className="px-3 py-1.5 rounded-md border border-white/[0.1] text-gray-300 hover:text-white"
                  >
                    ← Previous
                  </Link>
                ) : (
                  <span className="px-3 py-1.5 text-gray-700">← Previous</span>
                )}
                <span className="text-gray-500">
                  {page} / {totalPages.toLocaleString()}
                </span>
                {page < totalPages ? (
                  <Link
                    href={href({ page: page + 1, match: results.mode === 'partial' ? 'partial' : null })}
                    className="px-3 py-1.5 rounded-md border border-white/[0.1] text-gray-300 hover:text-white"
                  >
                    Next →
                  </Link>
                ) : (
                  <span className="px-3 py-1.5 text-gray-700">Next →</span>
                )}
              </nav>
            )}
          </section>
        )
      )}

      {/* What the archive holds */}
      <footer className="text-xs text-gray-600 flex flex-wrap gap-x-4 gap-y-1">
        {status.map(s => (
          <span key={s.leagueId}>
            {seasonOf.get(s.leagueId)}: {s.messages.toLocaleString()} messages{s.backfillDone ? '' : ' (importing)'}
          </span>
        ))}
      </footer>
    </div>
  );
}
