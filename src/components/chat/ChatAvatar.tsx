import { cn } from '@/lib/utils';

// A Sleeper user's avatar, or their initial when they have none
export default function ChatAvatar({
  avatar,
  name,
  isBot = false,
  size = 'md',
}: {
  avatar: string | null;
  name: string;
  isBot?: boolean;
  size?: 'sm' | 'md';
}) {
  if (avatar && /^[0-9a-f]+$/i.test(avatar)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`https://sleepercdn.com/avatars/thumbs/${avatar}`}
        alt=""
        width={size === 'sm' ? 28 : 36}
        height={size === 'sm' ? 28 : 36}
        loading="lazy"
        className={cn(size === 'sm' ? 'w-7 h-7' : 'w-9 h-9', 'rounded-full bg-gray-800 shrink-0')}
      />
    );
  }
  return (
    <div
      className={cn(
        size === 'sm' ? 'w-7 h-7 text-xs' : 'w-9 h-9 text-sm',
        'rounded-full shrink-0 flex items-center justify-center font-semibold',
        isBot ? 'bg-sleeper-accent/15 text-gold-400' : 'bg-gray-800 text-gray-400'
      )}
      aria-hidden="true"
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}
