# Wolog

A single-user workout tracker: Routines, an Exercise library, and dated Sessions of Sets. What it does is in [`docs/spec.md`](docs/spec.md); the words it uses are in [`CONTEXT.md`](CONTEXT.md).

It runs at `https://apps.marcusbailey.com/wolog/` on the apps server ([`marcus-bailey/apps-server`](https://github.com/marcus-bailey/apps-server)), behind that server's login (spec §8).

- **SPA:** React + TypeScript, built with Vite (`frontend/`)
- **API:** FastAPI on Python 3.13, SQLAlchemy, Alembic migrations (`backend/`)
- **Database:** PostgreSQL 17

```
Browser ──► /wolog/        ──► SPA
            /wolog/api/    ──► API ──► Postgres
            /wolog/health  ──► API
```

The app lives under `/wolog/`. The API itself answers on `/api/...` and `/health`; in production the apps server's nginx strips the prefix, and in development Vite's dev server does.

## Local development

Requires Docker. One command starts Postgres, the API (migrations first, then Uvicorn with reload) and Vite's dev server, with the source mounted:

```sh
docker compose up -d
```

Then open http://localhost:5173/wolog/. The API's OpenAPI docs are at http://localhost:8000/api/docs. Everything listens on 127.0.0.1 only.

There's no login in development, so the API never answers `401`. On the apps server, a `401` sends the browser to `/oauth2/start` and back to the same page, at most three times in two minutes.

To work outside Docker, you also need [uv](https://docs.astral.sh/uv/) and Node 24 (`.nvmrc`):

```sh
docker compose up -d postgres
cd backend && DATABASE_URL=postgresql+psycopg://wolog:wolog@localhost:5462/wolog \
  sh -c 'uv run alembic upgrade head && uv run uvicorn wolog.main:app --reload'
cd frontend && npm install && npm run dev
```

## Tests

The API tests run against a real Postgres, building a fresh `wolog_test` database from the migrations. Start the compose Postgres first:

```sh
docker compose up -d postgres
(cd backend && uv run pytest)
(cd frontend && npm test)
```

The frontend's layout tests (`*.browser.test.tsx`: every screen fits a phone's width) run in Chromium. Install it once with `(cd frontend && npx playwright install chromium)`.

| Where      | Command                                          | What it does                                   |
| ---------- | ------------------------------------------------ | ---------------------------------------------- |
| `backend`  | `uv run pytest`                                  | API tests (set `TEST_DATABASE_URL` to change DB) |
| `backend`  | `uv run ruff check . && uv run ruff format .`    | Lint and format                                |
| `backend`  | `uv run mypy`                                    | Type check (strict)                            |
| `backend`  | `uv run alembic revision -m "…"`                 | New migration in `migrations/versions/`        |
| `frontend` | `npm test`                                       | Unit and component tests (Vitest), and layout tests in Chromium |
| `frontend` | `npx vitest run --project unit`                  | Just the unit and component tests (no browser) |
| `frontend` | `npm run lint` / `npm run typecheck`             | ESLint / TypeScript (strict, no implicit `any`)|
| `frontend` | `npm run build`                                  | Production build for `/wolog/`                 |

CI (`.github/workflows/ci.yml`) runs all of these on every pull request and on main.

## Deploying to AWS

CI builds both production images for every commit on main and pushes them to GitHub's container
registry as `ghcr.io/marcus-bailey/wolog-{frontend,backend}:sha-<commit>`, keeping the newest 20
(pull requests build them too, without pushing).
The server pulls them; it never builds. On the server they run as the compose project `wolog`
(`docker-compose.aws.yml`, copied to `/srv/wolog/compose.yml`): `wolog-frontend` (nginx, read-only)
and `wolog-backend` (migrations, then one Uvicorn process), on the server's `apps-edge` network
(and `apps-db` for the API), publishing no port. The nginx routes live in apps-server
(`server/nginx/locations/wolog.inc`); Postgres and its backups are the server's too.

### Deploying

**Merging to `main` deploys.** Once CI has pushed the commit's images, its `deploy` job
(`.github/workflows/deploy.yml`) signs in to AWS with GitHub's OIDC token and runs the
`deploy-wolog` Systems Manager document on the server. The document writes the compose file,
pulls `sha-<commit>`, starts it and waits until both containers are healthy. Only then does it
record the tag as `WOLOG_TAG` in `/srv/wolog/.env` and remove older images. The Actions run
shows the server's output, and fails if the pull or a health check fails: the new containers are
left up for their logs, and `.env` still names the last healthy release. There's no SSH and no AWS
key in GitHub; the role, the document and the server's registration are in apps-server
(`infra/app-deploys.tf`; its README, "App deploys", has the details).

**`docker-compose.aws.yml` is applied from apps-server, not from here.** A compose file decides
what a container may do on the server, and the deploy runs as root on a server shared by every
app. So the server uses this file as of a commit pinned in apps-server, and a merge here alone
can't change it. Before deploying, the job compares the server's copy with this commit's
(ignoring comments and blank lines). When you change the file:

1. Merge as usual. The deploy fails with "docker-compose.aws.yml changed", before touching the
   server. That's expected.
2. In apps-server, set wolog's `compose_commit` in `infra/app-deploys.tf` to that commit's full
   hash, check `tofu plan`, and `tofu apply`.
3. Re-run the failed deploy job from the Actions tab. The new compose file and images go live
   together.

**Rolling back:** Actions tab, **Deploy**, **Run workflow** with the commit to deploy (a hash on
`main`; empty means main's latest). Its images must still be in the registry (the newest 20 are
kept). If the compose file has changed since that commit, the check stops it; pin that commit in
apps-server first.

Migrations run when the backend starts and don't undo: rolling back past a migration needs a
restore or a hand-written fix.

**By hand:** `deploy/aws/deploy.sh [commit]` still deploys over SSH from the Mac (home only),
copying this repo's compose file directly. Use it only if the automatic deploy is broken.

### First time

One-off setup on the server (`ssh admin@apps.marcusbailey.com`):

```sh
# The database and its user, in the shared Postgres. Hex, because the password goes into a URL.
PW=$(openssl rand -hex 24)
docker exec -i apps-postgres psql -U postgres -v ON_ERROR_STOP=1 \
  -c "CREATE ROLE wolog LOGIN PASSWORD '$PW'" -c "CREATE DATABASE wolog OWNER wolog"
sudo install -d -o admin -g admin /srv/wolog
(umask 077; echo "POSTGRES_PASSWORD=$PW" > /srv/wolog/.env); unset PW
```

The server is already logged in to GitHub's registry for the other apps; if a pull is refused,
make a classic token with only `read:packages` and run `docker login ghcr.io -u marcus-bailey`.

Then run **Deploy** from the Actions tab (or `deploy/aws/deploy.sh` from the Mac), and open
https://apps.marcusbailey.com/wolog/.
`.env.example` lists what `/srv/wolog/.env` holds.

### Handy commands (on the server)

```sh
cd /srv/wolog && docker compose ps                         # status
docker logs -f wolog-backend                               # API logs (migrations first)
docker exec -it apps-postgres psql -U postgres -d wolog    # SQL shell
```

### Restore drill

Backups belong to the apps server: its nightly job dumps every database, `wolog` included, to S3
(spec §9). Run this drill at first deploy and **after every Postgres major-version upgrade** of
`apps-postgres`: it proves a dump made by that Postgres restores.

```sh
# 1. A backup now (on the server); note the stamp it prints
ssh admin@apps.marcusbailey.com docker exec apps-backup backup.sh now

# 2. Its wolog dump (on the Mac, after `aws login`)
aws s3 ls s3://apps-server-backups-709987962479/<stamp>/          # wolog.dump is listed
aws s3 cp s3://apps-server-backups-709987962479/<stamp>/wolog.dump .

# 3. Restore it into a scratch database owned by wolog (as a real swap needs), and check the
#    latest Session is there
ssh admin@apps.marcusbailey.com 'docker exec apps-postgres createdb -U postgres -O wolog wolog_restored'
ssh admin@apps.marcusbailey.com 'docker exec -i apps-postgres pg_restore -U postgres -d wolog_restored --no-owner --role=wolog' < wolog.dump
ssh admin@apps.marcusbailey.com "docker exec apps-postgres psql -U postgres -d wolog_restored \
  -c 'select id, date, routine_id, day_id from session order by date desc limit 1'"
ssh admin@apps.marcusbailey.com "docker exec apps-postgres psql -U postgres -d wolog \
  -c 'select id, date, routine_id, day_id from session order by date desc limit 1'"   # the same row

# 4. Clean up, so the scratch copy isn't backed up too
ssh admin@apps.marcusbailey.com 'docker exec apps-postgres dropdb -U postgres wolog_restored'
rm wolog.dump
```

To restore for real, follow apps-server's README ("Restoring a backup"), restoring as in step 3
so the tables belong to `wolog` (with only `--no-owner` they'd belong to `postgres`, and the API
couldn't read them). Check it, then swap it in with the API stopped:

```sh
cd /srv/wolog && docker compose stop wolog-backend
docker exec apps-postgres psql -U postgres -v ON_ERROR_STOP=1 \
  -c 'ALTER DATABASE wolog RENAME TO wolog_old' -c 'ALTER DATABASE wolog_restored RENAME TO wolog'
docker compose start wolog-backend      # drop wolog_old once all is well
```

Drills passed:

| Date | Postgres | Backup stamp | Latest Session |
| ---- | -------- | ------------ | -------------- |
| 2026-11-28 | 17.12 | `2026-11-28T0610` | id 1, 2026-11-28 |

## Dependencies

Only versions at least two weeks old, as for the apps server's images: `backend/pyproject.toml` sets uv's `exclude-newer = "2 weeks"`, and for npm pass `--before=<date two weeks ago>` when adding or upgrading a package. Generate npm lockfile changes in a Linux container too (`docker run --rm -v "$PWD/frontend:/app" -w /app node:24-alpine npm install --package-lock-only …`), or `npm ci` in Docker misses Linux-only optional packages.
