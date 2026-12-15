import Link from 'next/link';
import ErrorState from '@/components/ErrorState';
import ChatAvatar from '@/components/chat/ChatAvatar';
import { chatSetupMissing, getChatSeasons } from '@/lib/chat/leagues';
import { getMemberStats } from '@/lib/chat/memberStats';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface PeoplePageProps {
  params: { leagueId: string };
  searchParams: Record<string, string | string[] | undefined>;
}

const SORTS = [
  { value: 'total', label: 'Total' },
  { value: 'avg', label: 'Per season' },
] as const;

const pct = (n: number, of: number) => {
  if (of <= 0) return '';
  const share = (n / of) * 100;
  return share < 0.1 ? '<0.1%' : `${share.toFixed(share < 10 ? 1 : 0)}%`;
};

// Messages per member per season, for the league's whole chat history
export default async function ChatPeoplePage({ params, searchParams }: PeoplePageProps) {
  const { leagueId } = params;
  const chatBase = `/league/${leagueId}/chat`;
  const base = `${chatBase}/people`;
  const sort = searchParams.sort === 'avg' ? 'avg' : 'total';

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

  let stats;
  try {
    const seasons = await getChatSeasons(leagueId);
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
    stats = await getMemberStats(seasons);
  } catch (error) {
    console.error('Chat member stats failed:', error);
    return (
      <ErrorState
        title="Chat Stats Are Unavailable"
        detail="The chat archive or Sleeper couldn't be reached. Try again in a minute."
        transient={false}
        action={{ href: base, label: 'Try Again' }}
      />
    );
  }

  // Oldest season first, reading left to right
  const seasons = [...stats.seasons].reverse();
  const current = stats.seasons[0]?.leagueId;
  const people = [...stats.people].sort((a, b) =>
    sort === 'avg' ? b.perSeason - a.perSeason || b.total - a.total : b.total - a.total || a.name.localeCompare(b.name)
  );
  const grandTotal = stats.seasons.reduce((n, s) => n + s.messages, 0);
  const anyLeftEarly = people.some(p => Object.values(p.seasons).some(s => s && !s.member));
  const search = (authorId: string, seasonLeagueId?: string) =>
    `${chatBase}?${new URLSearchParams({ author: authorId, ...(seasonLeagueId ? { season: seasonLeagueId } : {}) })}`;
  const th = 'px-3 py-3 text-xs font-medium text-gray-400 uppercase tracking-wider whitespace-nowrap';

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-sans font-semibold uppercase tracking-[0.2em] text-gold-500 mb-2">League Chat</p>
        <h1 className="text-3xl text-white">Who Talks the Most</h1>
        <p className="text-gray-400 mt-1">
          {grandTotal.toLocaleString()} messages from members across {seasons.length} seasons. Sleeper&apos;s system
          posts aren&apos;t counted.
        </p>
        <div className="keyline mt-4" />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link href={chatBase} className="text-gold-500/80 hover:text-gold-400">
          ← Back to chat search
        </Link>
        <span className="text-gray-600 sm:ml-auto">Sort by:</span>
        {SORTS.map(s => (
          <Link
            key={s.value}
            href={s.value === 'total' ? base : `${base}?sort=${s.value}`}
            className={
              sort === s.value
                ? 'px-2.5 py-1 rounded-full bg-sleeper-accent text-sleeper-dark font-medium text-xs'
                : 'px-2.5 py-1 rounded-full border border-white/[0.1] text-gray-300 hover:text-white text-xs'
            }
          >
            {s.label}
          </Link>
        ))}
      </div>

      <div className="panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-800/50">
            <tr>
              <th className={cn(th, 'text-left sticky left-0 z-10 bg-sleeper-dark lg:static lg:bg-transparent')}>Member</th>
              {seasons.map(s => (
                <th key={s.leagueId} className={cn(th, 'text-right')}>
                  {s.season}
                  {s.leagueId === current && <span className="block normal-case tracking-normal text-[10px] text-gray-500">so far</span>}
                </th>
              ))}
              <th className={cn(th, 'text-right', sort === 'total' && 'text-gold-400')}>Total</th>
              <th className={cn(th, 'text-right')}>Seasons</th>
              <th className={cn(th, 'text-right', sort === 'avg' && 'text-gold-400')}>Per season</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {people.map(p => (
              <tr key={p.authorId} className="hover:bg-white/[0.02]">
                <td className="px-3 py-2 sticky left-0 z-10 bg-sleeper-dark lg:static lg:bg-transparent">
                  <Link href={search(p.authorId)} className="flex items-center gap-2 text-white hover:text-gold-400 whitespace-nowrap">
                    <ChatAvatar avatar={p.avatar} name={p.name} size="sm" />
                    {p.name}
                  </Link>
                </td>
                {seasons.map(s => {
                  const cell = p.seasons[s.leagueId];
                  if (!cell) {
                    return (
                      <td key={s.leagueId} className="px-3 py-2 text-right text-gray-700" title="Not in the league this season">
                        —
                      </td>
                    );
                  }
                  return (
                    <td key={s.leagueId} className="px-3 py-2 text-right tabular-nums">
                      {cell.messages > 0 ? (
                        <Link
                          href={search(p.authorId, s.leagueId)}
                          className="text-gray-200 hover:text-gold-400"
                          title={`${pct(cell.messages, s.messages)} of the ${s.season} chat`}
                        >
                          {cell.messages.toLocaleString()}
                        </Link>
                      ) : (
                        <span className="text-gray-500">0</span>
                      )}
                      {!cell.member && (
                        <span className="text-gray-500" title="Posted this season but had left the league by its end">
                          †
                        </span>
                      )}
                      {cell.messages > 0 && (
                        <span className="block text-[10px] text-gray-600">{pct(cell.messages, s.messages)}</span>
                      )}
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-right tabular-nums font-medium text-white">{p.total.toLocaleString()}</td>
                <td className="px-3 py-2 text-right tabular-nums text-gray-400">{p.seasonsIn}</td>
                <td className="px-3 py-2 text-right tabular-nums text-gray-200">{Math.round(p.perSeason).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-white/[0.08] text-gray-400">
            <tr>
              <td className="px-3 py-2 sticky left-0 z-10 bg-sleeper-dark lg:static lg:bg-transparent text-xs uppercase tracking-wider">All members</td>
              {seasons.map(s => (
                <td key={s.leagueId} className="px-3 py-2 text-right tabular-nums">
                  {s.messages.toLocaleString()}
                  <span className="block text-[10px] text-gray-600 whitespace-nowrap">{s.members} members</span>
                </td>
              ))}
              <td className="px-3 py-2 text-right tabular-nums text-white">{grandTotal.toLocaleString()}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="text-xs text-gray-500 space-x-3">
        <span>— not in the league that season.</span>
        {anyLeftEarly && <span>† posted that season but had left the league by its end.</span>}
        <span>
          Seasons run from the league&apos;s renewal in early January to the next, so they line up with calendar years
          within a few days. Per season counts only the seasons each member was there for. Click a number to read those
          messages.
        </span>
      </p>
    </div>
  );
}
