import Link from 'next/link';
import type { ChatMessageView } from '@/lib/chat/search';
import type { SettingChange, SettingValue } from '@/lib/chat/normalize';
import { scoringLabel, scoringValue } from '@/lib/scoringLabels';
import { HIGHLIGHT_END, HIGHLIGHT_START } from '@/lib/chat/search';
import { cn } from '@/lib/utils';
import LocalTime from './LocalTime';

// What Sleeper's bot attachments are, for the ones we don't render
const ATTACHMENT_LABELS: Record<string, string> = {
  transactions: 'Transaction',
  trade_block_player: 'Trade block',
  trade_block_pick: 'Trade block',
  player_nickname_update: 'Player nickname',
  team_name_update: 'Team name change',
  league_report: 'League report',
  schedule: 'Schedule',
  share: 'Shared message',
  draft_time: 'Draft time',
  draft_order: 'Draft order',
};

// Turn highlight markers from the search into <mark>s
function Highlighted({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest) {
    const start = rest.indexOf(HIGHLIGHT_START);
    if (start === -1) {
      parts.push(rest);
      break;
    }
    const end = rest.indexOf(HIGHLIGHT_END, start);
    if (end === -1) {
      parts.push(rest.replace(HIGHLIGHT_START, ''));
      break;
    }
    if (start > 0) parts.push(rest.slice(0, start));
    parts.push(
      <mark key={key++} className="bg-gold-500/25 text-gold-300 rounded px-0.5">
        {rest.slice(start + 1, end)}
      </mark>
    );
    rest = rest.slice(end + 1);
  }
  return <>{parts}</>;
}

function Avatar({ avatar, name, isBot }: { avatar: string | null; name: string; isBot: boolean }) {
  if (avatar && /^[0-9a-f]+$/i.test(avatar)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`https://sleepercdn.com/avatars/thumbs/${avatar}`}
        alt=""
        width={36}
        height={36}
        loading="lazy"
        className="w-9 h-9 rounded-full bg-gray-800 shrink-0"
      />
    );
  }
  return (
    <div
      className={cn(
        'w-9 h-9 rounded-full shrink-0 flex items-center justify-center text-sm font-semibold',
        isBot ? 'bg-sleeper-accent/15 text-gold-400' : 'bg-gray-800 text-gray-400'
      )}
      aria-hidden="true"
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

// "waiver_day_of_week" -> "Waiver day of week"
const humanize = (key: string) => key.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

function formatSetting(value: SettingValue, key: string, scoring: boolean): string {
  if (value === null) return 'unset';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number') return scoring ? scoringValue(key, value) : String(Math.round(value * 100) / 100);
  return value;
}

// What a settings change changed, one line per setting
function SettingChanges({ type, changes }: { type: string; changes: SettingChange[] }) {
  if (changes.length === 0) return null;
  const scoring = type.startsWith('scoring');
  return (
    <ul className="mt-2 w-fit max-w-full rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-sm space-y-1">
      {changes.map(c => (
        <li key={c.key} className="flex flex-wrap gap-x-2">
          <span className="text-gray-400">{scoring ? scoringLabel(c.key) : humanize(c.key)}</span>
          <span className="text-gray-200 tabular-nums">
            {formatSetting(c.from, c.key, scoring)} <span className="text-gray-500">→</span>{' '}
            <span className="text-gold-300">{formatSetting(c.to, c.key, scoring)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Attachment({ message }: { message: ChatMessageView }) {
  const a = message.attachment;
  if (!a) return null;

  if ((a.type === 'photo' || a.type === 'gif' || a.type === 'giphy') && 'url' in a) {
    return (
      <a href={a.url} target="_blank" rel="noopener noreferrer" className="block mt-2 w-fit">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={a.url}
          alt={a.type === 'photo' ? 'Photo' : 'GIF'}
          loading="lazy"
          className="max-h-60 max-w-full sm:max-w-sm rounded-lg border border-white/[0.06] bg-gray-900"
        />
      </a>
    );
  }
  if (a.type === 'video' && 'url' in a) {
    return (
      <a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-block mt-2 text-sm text-gold-400 hover:underline">
        ▶ Video
      </a>
    );
  }
  if (a.type === 'poll' && 'prompt' in a) {
    return (
      <div className="mt-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-3 text-sm max-w-md">
        <p className="text-[11px] uppercase tracking-wider text-gray-500 mb-1">Poll</p>
        <p className="text-gray-200 whitespace-pre-wrap">{a.prompt}</p>
        {a.choices.length > 0 && (
          <ul className="mt-2 space-y-1 text-gray-400">
            {a.choices.map((choice, i) => (
              <li key={i}>• {choice}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if ('changes' in a) return <SettingChanges type={a.type} changes={a.changes} />;
  const label = ATTACHMENT_LABELS[a.type];
  if (label && !message.text) {
    return (
      <span className="inline-block mt-1 text-xs px-2 py-0.5 rounded-full bg-white/[0.05] text-gray-400">{label}</span>
    );
  }
  // Replies are drawn above the text; anything else unknown is skipped
  return null;
}

interface ChatMessageProps {
  message: ChatMessageView;
  season?: string | null;
  contextHref: (messageId: string) => string;
  // Link to the message's place in the conversation
  showContextLink?: boolean;
  focused?: boolean;
}

export default function ChatMessage({ message, season, contextHref, showContextLink = true, focused = false }: ChatMessageProps) {
  const reply = message.attachment?.type === 'reply' && 'messageId' in message.attachment ? message.attachment : null;
  const reactionCount = message.reactions ? Object.values(message.reactions).reduce((n, c) => n + (Number(c) || 0), 0) : 0;

  return (
    <article
      id={`m${message.messageId}`}
      className={cn(
        'flex gap-3 px-4 py-3 scroll-mt-24',
        focused && 'bg-gold-500/[0.07] ring-1 ring-inset ring-gold-500/40 rounded-lg'
      )}
    >
      <Avatar avatar={message.authorAvatar} name={message.authorName} isBot={message.isBot} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={cn('font-semibold text-sm', message.isBot ? 'text-gold-400' : 'text-white')}>
            {message.authorName}
          </span>
          <LocalTime date={message.createdAt.toISOString()} className="text-xs text-gray-500" />
          {season && <span className="text-[11px] text-gray-600">{season} season</span>}
          {message.editedAt && <span className="text-[11px] text-gray-600">(edited)</span>}
        </div>

        {reply && (
          <Link
            href={contextHref(reply.messageId)}
            className="mt-1 block border-l-2 border-gray-700 pl-2 text-xs text-gray-500 hover:text-gray-300 truncate"
          >
            ↪ {reply.displayName}: {reply.text || '…'}
          </Link>
        )}

        {message.text && (
          <p className="mt-0.5 text-sm text-gray-200 whitespace-pre-wrap break-words">
            {message.highlighted ? <Highlighted text={message.highlighted} /> : message.text}
          </p>
        )}

        <Attachment message={message} />

        {(reactionCount > 0 || showContextLink) && (
          <div className="mt-1 flex items-center gap-3 text-xs text-gray-500">
            {reactionCount > 0 && (
              <span>
                {reactionCount} reaction{reactionCount === 1 ? '' : 's'}
              </span>
            )}
            {showContextLink && (
              <Link href={contextHref(message.messageId)} className="text-gold-500/80 hover:text-gold-400">
                View in conversation →
              </Link>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
