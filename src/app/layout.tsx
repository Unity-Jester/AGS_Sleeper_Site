import type { Metadata } from 'next';
import { Fraunces, Instrument_Sans } from 'next/font/google';
import './globals.css';
import Navigation from '@/components/Navigation';
import { chatHomeLeagueId, chatSetupMissing, getHomeChatSeasons } from '@/lib/chat/leagues';

const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-display',
  axes: ['opsz'],
});

const instrumentSans = Instrument_Sans({
  subsets: ['latin'],
  variable: '--font-body',
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')
  ),
  title: 'Dynasty League Hub',
  description:
    'Standings, matchups, trade grades, draft analysis, and league history for any Sleeper dynasty league.',
};

// Seasons with an archived chat, for the nav's Chat link
async function chatLeagueIds(): Promise<string[]> {
  const home = chatHomeLeagueId();
  if (!home || chatSetupMissing().length > 0) return [];
  try {
    return (await getHomeChatSeasons())?.map(s => s.leagueId) ?? [home];
  } catch {
    return [home];
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${fraunces.variable} ${instrumentSans.variable}`}>
      <body className="font-sans">
        <div className="min-h-screen">
          <Navigation chatLeagueIds={await chatLeagueIds()} />
          <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
