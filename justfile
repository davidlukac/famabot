# famabot — run `just` to see available recipes.

default:
    @just --list

# famabot CLI pass-through: just dev list | browse | watchlist list | reevaluate -s gaming-pc
dev *args:
    npm run dev -- {{args}}

# One scrape+eval pass in the foreground. Knobs default to the backfill-sized
# run; e.g. `just poll 8 3 4 8` for a small test pull. Candidate rechecks run
# first (recheck=0 skips them).
poll cap="150" smin="15" smax="20" gap="10" recheck="8":
    FAMABOT_LISTING_CAP={{cap}} \
    FAMABOT_SCROLL_ROUNDS_MIN={{smin}} \
    FAMABOT_SCROLL_ROUNDS_MAX={{smax}} \
    FAMABOT_DETAIL_GAP_S={{gap}} \
    FAMABOT_RECHECK_PER_POLL={{recheck}} \
    npm run dev -- poll

# Same as `poll` but detached — survives this terminal closing; logs to .data/poll.log
poll-bg cap="150" smin="15" smax="20" gap="10" recheck="8":
    FAMABOT_LISTING_CAP={{cap}} \
    FAMABOT_SCROLL_ROUNDS_MIN={{smin}} \
    FAMABOT_SCROLL_ROUNDS_MAX={{smax}} \
    FAMABOT_DETAIL_GAP_S={{gap}} \
    FAMABOT_RECHECK_PER_POLL={{recheck}} \
    nohup npm run dev -- poll > .data/poll.log 2>&1 & \
    echo "poll detached (pid $!) — watch with: just logs"

# The ~90 min repeating poll loop, detached; logs to .data/watch.log
watch:
    nohup npm run dev -- watch > .data/watch.log 2>&1 & \
    echo "watch detached (pid $!) — watch with: just logs watch"

# Tail a run log: just logs | just logs watch | just logs famabot
logs name="poll":
    tail -f .data/{{name}}.log

# Stop any running poll/watch. Kills the tsx children directly — the npm
# wrapper dies first and would otherwise orphan them.
stop:
    pkill -f 'src/cli.ts poll' || true
    pkill -f 'src/cli.ts watch' || true
    @echo "stopped — any serve process is untouched"

# Local web report (foreground; ctrl-c to stop)
serve:
    npm run dev -- serve

# One-time headed Facebook login
login:
    npm run dev -- login

test:
    npm test

# typecheck + lint + format + tests (what CI runs)
check:
    npm run typecheck && npm run lint && npm run format:check && npm run test:coverage
