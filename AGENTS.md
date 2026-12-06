## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Deploying

Merges to `main` deploy to the AWS server automatically (`.github/workflows/deploy.yml`; README,
"Deploying"). The AWS side (role, SSM document, server registration) lives in
marcus-bailey/apps-server, `infra/app-deploys.tf`.

- A change to `docker-compose.aws.yml` does nothing on the server until wolog's
  `compose_commit` in apps-server is updated and applied. Until then, deploys fail with
  "docker-compose.aws.yml changed". When you change the file, tell the user this step is needed.
  Don't try to fix the failed deploy from this repo.
- Don't add `{{` to `docker-compose.aws.yml`: it goes into an SSM document, which would read it as
  a parameter.
- Never pass a compose file or a command to the deploy: its only input is the image tag.
