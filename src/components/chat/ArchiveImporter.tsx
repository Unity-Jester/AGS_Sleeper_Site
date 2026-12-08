'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

// While older seasons are still being imported, keep the import going
// from the open page: each call to the sync endpoint imports up to ~40s
// worth, then the page refreshes to show the new totals. It stops when
// the server renders the page without this component (import complete),
// on unmount, or after repeated failures.
export default function ArchiveImporter() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const failures = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      while (!cancelled) {
        let wait = 2_000;
        try {
          const response = await fetch('/api/chat/sync', { method: 'POST' });
          if (!response.ok) throw new Error(String(response.status));
          const body = (await response.json()) as { saved?: number };
          failures.current = 0;
          // Nothing saved: another tab or the cron is doing the work
          if (!body.saved) wait = 15_000;
        } catch {
          failures.current++;
          if (failures.current >= 3) {
            if (!cancelled) setFailed(true);
            return;
          }
          wait = 10_000;
        }
        if (cancelled) return;
        router.refresh();
        await new Promise(resolve => setTimeout(resolve, wait));
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <span className="text-xs text-gray-500">
      {failed ? 'Import paused; it will resume on the next visit.' : 'Importing in the background while this page is open…'}
    </span>
  );
}
