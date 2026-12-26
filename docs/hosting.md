# Running the platform

One server with Docker runs everything: the database, the web pages, the service behind them, timed jobs and the web server that handles the certificate. It can be a server from AWS (Singapore or Mumbai) or from a data centre in Bangladesh.

## First time

1. Point your domain at the server.
2. `cp deploy/env.example deploy/.env` and fill it in.
3. `deploy/deploy.sh`
4. Create your own account (once):

   ```
   docker compose -p platform --env-file deploy/.env -f deploy/compose.yaml run --rm \
     -e ADMIN_NAME='Your name' -e ADMIN_EMAIL='you@example.com' -e ADMIN_PASSWORD='a long password' \
     api pnpm --filter @app/api run setup
   ```

## A new version

`git pull && deploy/deploy.sh`. The new copy starts beside the old one, which stops only after the new one answers.

## A test site

Use a second settings file and name: `ENV_FILE=.env.test deploy/deploy.sh test`, with another domain or `HTTP_PORT` and `HTTPS_PORT`.

## Backups

Every day, from the server (for example with cron): `deploy/backup.sh /var/backups/platform`. Keep a copy away from the server, and keep `SECRETS_KEY` somewhere else.

To put a backup back into a new, empty installation: `deploy/restore.sh <file>`, then `deploy/deploy.sh`.

## Watching it

`https://your-address` is the site. The service answers `/health` inside the server and reports 503 when the database is down or a timed job fails.
