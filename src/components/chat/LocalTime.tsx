'use client';

import { useEffect, useState } from 'react';

const format = (date: Date, timeZone?: string) =>
  date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });

// A timestamp in the reader's own time zone. The server doesn't know it,
// so the first render shows UTC and the browser swaps in local time.
export default function LocalTime({ date, className }: { date: string; className?: string }) {
  const [text, setText] = useState(() => `${format(new Date(date), 'UTC')} UTC`);
  useEffect(() => setText(format(new Date(date))), [date]);
  return (
    <time dateTime={date} className={className}>
      {text}
    </time>
  );
}
