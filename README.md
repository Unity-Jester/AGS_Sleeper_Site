# Dynasty League Hub

A premium Next.js hub for Sleeper fantasy football leagues with enhanced features. Works with **any** Sleeper league — enter a league ID or Sleeper username on the landing page, or configure a default league for your own deployment.

## Features

- **Dashboard**: Current standings, this week's matchups, power rankings, weekly awards (top score, biggest blowout, closest call), luck index (all-play expected wins vs actual record), and recent activity
- **Matchup Center**: Week-by-week matchup browser with detailed lineup comparisons and all-time head-to-head records
- **Draft Center**: Draft board visualization, draft value analysis comparing pick value at draft time vs current value, manager rankings by draft performance, best/worst picks tracking across all seasons
- **Trade Center**: Trade analyzer with real-time valuations (2 and 3-team trades), trade report cards with curve grades (A+ to F) and win/loss records, historical trade browser across all seasons with value analysis at time of trade
- **League History**: Championship tracker, all-time records, head-to-head rivalry grid, and season-by-season archive
- **Settings**: League configuration display including roster positions, scoring settings, waiver rules, and trade settings
- **Chat search** (optional, one league per deployment): every season of the league chat archived to Postgres and searchable by word, phrase, member and season, with each result viewable in its conversation. See [Chat search](#chat-search)
- **Multi-league**: All pages live under `/league/<leagueId>`; visitors can look up their own leagues by Sleeper username at `/start`

## Setup

1. Install dependencies:
```bash
npm install
```

2. (Optional) Configure a default league in `.env.local` — see `.env.example`:
```
NEXT_PUBLIC_LEAGUE_ID=your_league_id_here
```

Without a default league, the landing page asks for a league ID or Sleeper username. Find your League ID in the Sleeper app under League Settings.

3. Run the development server:
```bash
npm run dev
```

4. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_LEAGUE_ID` | No | Default league for this deployment; `/` redirects to it |
| `HISTORICAL_VALUES_CSV_URL` | No | Override the CSV export URL for historical player/pick values (defaults to the shared community Google Sheet) |
| `SLEEPER_TOKEN` | For chat search | Sleeper login token used to read the league chat (see below). Server-only; treat it like a password |
| `DATABASE_URL` | For chat search | Postgres connection string for the chat archive (Neon's works as-is) |
| `CHAT_LEAGUE_ID` | No | The league whose chat is archived; defaults to `NEXT_PUBLIC_LEAGUE_ID` |

## Chat search

Sleeper's chat isn't in its public API, so this feature reads it the way the Sleeper app does, through `sleeper.com/graphql`, signed in as one league member. The site copies the chat into Postgres and searches it there.

**Setup**

1. **Database**: in Vercel, open the project's Storage tab, then Create Database, then Neon, and connect it to the project. That sets `DATABASE_URL`. The tables are created on first use.
2. **Token**: sign in at sleeper.com and copy your token (the `eyJ…` value the site sends as its `Authorization` header). Add it as `SLEEPER_TOKEN`, bare: no quotes and no `Bearer`. It expires after about two years; the Chat page warns 30 days before.
3. **League**: set `CHAT_LEAGUE_ID` (or `NEXT_PUBLIC_LEAGUE_ID`) to any season of the league. Every earlier season is included, and so is next season after the league renews.
4. Redeploy, then open the league's **Chat** page. The first visit starts importing the archive. With the page open it takes a few minutes for five seasons (about 95,000 messages). To import it all in one go instead, run `npm run chat:sync` from any machine with the three variables set.

**System posts**: Sleeper's `sys` account posts transactions, trade-block listings, name changes and commissioner actions (schedule, draft order and time, roster fixes, owner changes, members joining or removed, dues) into the chat. They're hidden from searches by default; the Show menu, the quick-view links and the `sys` entry in the person menu bring them up. Sleeper doesn't post league *settings* changes (waivers, scoring) to the chat or expose them anywhere else this token can reach, so those can't be shown.

**Staying current**: each Chat page view pulls the newest messages (at most every two minutes), and a daily Vercel cron (`vercel.json`) calls `/api/chat/sync` for everything else. Edits and reactions are picked up as messages are re-read; deleted messages stay in the archive.

**Privacy**: the page is public. Only the configured league's chat is served, never other leagues the token's account belongs to, and the token never leaves the server.

## Testing

```bash
npm test
```

Unit tests (vitest) cover the trade analysis engine, historical value lookups, season stats (luck index, weekly awards), and shared utilities.

## Deployment to Vercel

1. Push your code to a GitHub repository
2. Import the project in [Vercel](https://vercel.com)
3. (Optional) Add `NEXT_PUBLIC_LEAGUE_ID` in Vercel's project settings
4. Deploy

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Styling**: Tailwind CSS
- **API**: Sleeper API (no authentication required), FantasyCalc + DynastyProcess for player values
- **Testing**: Vitest
- **Chat archive**: Postgres (Neon) via `postgres`, full-text search with `tsvector`

## Project Structure

```
src/
├── app/
│   ├── layout.tsx              # Root layout with navigation
│   ├── page.tsx                # Landing: redirects to default/last league or shows picker
│   ├── start/                  # League picker (league ID or username lookup)
│   ├── api/chat/sync/          # Chat sync endpoint (daily cron + in-page import)
│   └── league/[leagueId]/
│       ├── page.tsx            # Dashboard
│       ├── matchups/           # Matchup center
│       ├── draft/              # Draft center with value analysis
│       ├── trades/             # Trade center with report cards
│       ├── history/            # League history + H2H rivalry grid
│       ├── chat/               # Chat search
│       └── settings/           # League settings display
├── components/                 # UI components (server + client)
└── lib/
    ├── sleeper.ts              # Sleeper API client (parallelized fetch helpers)
    ├── types.ts                # TypeScript types
    ├── utils.ts                # Shared helpers (team names, name normalization, CSV)
    ├── rankings.ts             # FantasyCalc / DynastyProcess player values
    ├── tradeAnalysis.ts        # Trade analysis and curve grading
    ├── seasonStats.ts          # Luck index and weekly awards
    ├── historicalValues.ts     # Historical player/pick value data
    └── chat/                   # Chat archive: Sleeper GraphQL client, sync, Postgres store, search
scripts/
└── chat-sync.ts                # One-shot full chat import (npm run chat:sync)
```
