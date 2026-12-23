# Dynasty League Hub

A premium Next.js hub for Sleeper fantasy football leagues with enhanced features. Works with **any** Sleeper league — enter a league ID or Sleeper username on the landing page, or configure a default league for your own deployment.

## Features

- **Dashboard**: Current standings, this week's matchups, power rankings, weekly awards (top score, biggest blowout, closest call), luck index (all-play expected wins vs actual record), and recent activity
- **Matchup Center**: Week-by-week matchup browser with detailed lineup comparisons and all-time head-to-head records
- **Draft Center**: Draft board visualization, draft value analysis comparing pick value at draft time vs current value, manager rankings by draft performance, best/worst picks tracking across all seasons
- **Trade Center**: Trade analyzer with real-time valuations (2 and 3-team trades) adjusted for the league's scoring, trade report cards with curve grades (A+ to F) and win/loss records, historical trade browser across all seasons with value analysis at time of trade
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

## League scoring adjustment

The trade calculator's market values assume standard scoring at the league's PPR level, so the calculator rescales them for leagues that score differently (points per completion, TE premium, reduced receiving yards and so on). Each player's last three seasons of Sleeper stats, the latest counting most, are scored with the league's rules and with standard ones; his value moves by the change in his points over a replacement-level starter, measured as a share of the whole league's. Fringe players and players with under six games move with their position instead, no value moves more than +50% or -30%, and dynasty values take three quarters of the adjustment that this-season values take in full. The power rankings use the same adjusted values in both columns. Trade report cards, and the trade values shown with each trade, are graded in adjusted values too: a trade's value at the time uses that season's scoring rules and the three seasons played by then, its value today uses the current ones, and a traded pick is adjusted only once it has become a player. Picks, waiver values and the other pages keep unadjusted market values.

### Draft pick values

Next year's picks are priced by where they land. Until the draft order is set in Sleeper, that is early, mid or late, from each team's projected finish and FantasyCalc's price for that third of the round; any pick's slot can also be set by hand in the calculator. A specific slot uses the first of these available: FantasyCalc's own price for the slot; the rookie due there if the class goes in order of value, once a full round of rookies is priced; or the tier's price split by the average shape of the 2021-2024 classes, which puts the 1.01 about 13% above an early 1st and the 1.03 and 1.04 below it. The "Generational 1.01" option splits the early 1sts like 2023's Bijan Robinson class instead (about 20%).

Trade report cards price a rookie pick at its slot when it was traded in the draft's calendar year, and as a mid pick before that, when nobody knew where it would land.

## Chat search

Sleeper's chat isn't in its public API, so this feature reads it the way the Sleeper app does, through `sleeper.com/graphql`, signed in as one league member. The site copies the chat into Postgres and searches it there.

**Setup**

1. **Database**: in Vercel, open the project's Storage tab, then Create Database, then Neon, and connect it to the project. That sets `DATABASE_URL`. The tables are created on first use.
2. **Token**: sign in at sleeper.com and copy your token (the `eyJ…` value the site sends as its `Authorization` header). Add it as `SLEEPER_TOKEN`, bare: no quotes and no `Bearer`. It expires after about two years; the Chat page warns 30 days before.
3. **League**: set `CHAT_LEAGUE_ID` (or `NEXT_PUBLIC_LEAGUE_ID`) to any season of the league. Every earlier season is included, and so is next season after the league renews.
4. Redeploy, then open the league's **Chat** page. The first visit starts importing the archive. With the page open it takes a few minutes for five seasons (about 95,000 messages). To import it all in one go instead, run `npm run chat:sync` from any machine with the three variables set.

**System posts**: Sleeper's `sys` account posts settings changes (with each setting's old and new value), transactions, trade-block listings, name changes and commissioner actions (schedule, draft order and time, roster fixes, owner changes, members joining or removed, dues) into the chat. They're hidden from searches by default; the Show menu, the quick-view links and the `sys` entry in the person menu bring them up.

**Messages by member** (`/league/<id>/chat/people`, linked from the Chat page): each member's message count for every season, with their share of that season's chat, their total and an average over only the seasons they were in the league. A dash means they weren't in the league that season (from Sleeper's member list for it); a † marks posts from someone who had left by the season's end. Sleeper's system posts aren't counted.

**Settings history**: Sleeper posts scoring changes in the chat but changes some settings, waivers among them, without a word, and keeps no history of either. So the site keeps its own: each Chat page view (at most every 10 minutes) and the daily sync compare the current season's settings with the last snapshot, and record each difference with the window it happened in (between the check before and the check that found it). The Settings changes view (`?show=settings`) shows these, and how each season's settings differ from the season before; a renewed league starts as a copy of the old one, so each of those differences was made during that season. Changes before the first check can only be dated to the season. Tests for the check itself run against a real database when `TEST_DATABASE_URL` is set, and are skipped otherwise.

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
