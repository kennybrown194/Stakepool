# StakeOff

Online chess and snooker with virtual-coin stakes. Static pages + one Vercel function, Redis as the only database, no npm dependencies.

## Deploy (GitHub + Vercel)
1. Push this folder to a GitHub repository.
2. In Vercel: **Add New → Project**, import the repository (framework preset: Other, no build command).
3. **Storage** tab: add an Upstash Redis database from the Marketplace and connect it. Leave eviction **off**.
4. **Settings → Environment Variables**: add `SETUP_TOKEN` (16+ random characters). Redeploy.
5. Open `/api/health` — it should show `{"ok":true}`.
6. Create your account, open `/admin.html`, enter the setup token. You are now the administrator. This works once.

## Run locally
    cp .env.example .env    # set REDIS_URL and SETUP_TOKEN
    npm run dev             # http://localhost:3000

## Test
    redis-server --port 6399 --daemonize yes
    npm test                        # WARNING: flushes database 1 on port 6399
    TRANSPORT=rest node --test tests/api.test.js

## Roles
| Role | Can |
|---|---|
| Player | play, stake coins, file disputes |
| Moderator | also review disputes (keep or void a result) |
| Admin | also manage users, coins, roles, reset codes, settings, audit log |

## Game rules
- **Chess:** full rules, checked on the server.
- **Snooker:** simplified. Turns alternate every stroke, any ball scores its value, potting the white gives the opponent 4. The frame ends when the table is cleared or after 60 strokes.
- Running out of turn time loses (in chess, a lone king cannot win on time: it is a draw). It is applied the next time either player opens the site.

## Redis keys
`user:{id}`, `email:{email}`, `name:{name}`, `users`, `bal:{id}`, `ledger:{id}`, `notes:{id}`, `session:{hash}`, `reset:{id}`,
`match:{id}`, `matchver:{id}`, `matches:open|all|finished`, `mine:{id}`, `live:{id}`, `dispute:{id}`, `disputes`,
`leaderboard`, `settings`, `audit`, `stats:fees`, `admin:claimed`, `rl:{key}`

Coin changes and match results are written in one Lua transaction.

## Limits to know before launch
- **Coins have no money value.** Adding deposits or cash payouts makes this a regulated gaming business: get legal advice and the required licence first. It also needs identity and age checks, which this does not have (18+ is self-declared).
- **Cheating:** moves are validated, but the server cannot tell whether a player is using a chess engine.
- **Redis usage:** an open live match polls every 2.5 s (about 4,300 commands per hour per viewer). Check your plan's limit.
- **Backups:** turn on your provider's backups; Redis holds everything.
- No email sending: password resets use one-time codes issued by an admin.
- Admin user search covers the newest 500 accounts.
