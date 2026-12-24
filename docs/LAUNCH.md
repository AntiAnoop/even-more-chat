# Putting the CRM on a real server

This starts the CRM in **practice mode**: real accounts and a real address, but no message can reach WhatsApp. Nothing here has been done yet. GitHub rehearses it on every pull request with `tests/launch/rehearsal.mjs`, on a throw-away machine and with a local Supabase, so the first run on a hosted project is still a first.

Every step marked **Owner** costs money, accepts terms or handles a password. A coding tool must not do those.

## Before you start
| Needed | Who | Note |
|---|---|---|
| Public name, without "WhatsApp" or "Meta" | Owner | The build refuses such names |
| Domain name | Owner | Example: `app.example.com` |
| Server: Linux, 2 GB memory, Docker with Compose 2.24 or newer, ports 80 and 443 open | Owner | Check first what already runs on an existing server |
| Supabase project | Owner | Choose the region. Check the plan's current limits, pausing rules and backups |
| E-mail sending service (SMTP) for Supabase | Owner | The built-in one is only for tests |
| Lawyer's check of `web/pages.ts` | Owner | Until then the pages say "Draft" |
| Independent security review | Owner | K-035. Use made-up data until it is done |

## 1. Supabase
1. **Owner:** create the project and keep the database password in a password manager.
2. From the project folder, on a trusted computer: `npx supabase@3.7.0 login`, `npx supabase@3.7.0 link`, then `npx supabase@3.7.0 db push --dry-run`. Read the list. Then run it without `--dry-run`.
3. Under Authentication:
   - Site URL `https://app.example.com`, no other redirect addresses
   - Confirm email **on**. One-time code: 6 digits, 900 seconds
   - Minimum password length 10 or more, and leaked-password protection if the plan has it
   - Authenticator app (TOTP) on
   - SMTP: your own service. Reset-password e-mail: paste `supabase/templates/recovery.html`, subject "Your password reset code"
   - Lower the rate limits for sign-in, codes and e-mails (K-020)
4. Under API: only the `public` schema is exposed. Never add `crm_fake`.
5. In the SQL editor, give the two service accounts long random passwords of **letters and digits only** (other characters can break the worker's address). They already exist, but cannot sign in without one:
   `alter role crm_worker login password '…'; alter role crm_backup login password '…';`
6. Still in the SQL editor, run `infra/limits.sql`. Without daily limits every message is refused.
7. Create your own account in the app after step 3, turn on the authenticator, then make it the operator as docs/api.md describes.

## 2. Backup key
On your **own computer**, not on the server: `age-keygen -o crm-backup-key.txt` ([age](https://github.com/FiloSottile/age)). Keep the file in two safe places, for example a password manager and a USB stick. **Without it no backup can ever be opened.** Only the line that starts with `age1` goes on the server.

## 3. Server
1. Point the domain at the server.
2. `git clone` the repository, `git switch main`, `cd infra`
3. `cp settings.example .env` and fill it in. Nothing in it is secret.
4. `mkdir -m 700 secrets` and add three files, readable inside (`chmod 444 secrets/*`):
   - `worker_database_url`: `postgresql://crm_worker:PASSWORD@HOST:5432/postgres`. Use the **session pooler** from Supabase's Connect page (port 5432), here and in `.env`. Its user names are `crm_worker.PROJECT` and `crm_backup.PROJECT`. The direct address usually needs IPv6, and the transaction pooler does not work.
   - `backup_database_password`: only the password of `crm_backup`
   - `database_ca`: the certificate from Supabase's database settings
5. `sudo install -d -o 70 -g 70 -m 700 backups`
6. `docker compose up -d --build`

After about two minutes `https://app.example.com/healthz` answers `ok`. Until the first backup has finished it says `backup`.

## 4. Check before anybody uses it
- Sign up, confirm the e-mail, make a workspace, turn on the authenticator, reset the password once
- `/privacy`, `/terms` and `/delete-account` open, with the right name and address
- Do one restore (below) into a second, empty project
- Ask an uptime service to call `/healthz` every five minutes and alert you
- Copy `infra/backups` to another place every day, not at the same company as the server. That copy is **not automatic yet**. Delete copies older than 35 days there too, because the privacy page promises it

## What `/healthz` means
| Answer | Meaning | Do this |
|---|---|---|
| `ok` | Everything runs | |
| 502 | The worker is stopped | `docker compose up -d worker`, then `docker compose logs --tail 50 worker` |
| `worker` | No finished round for a minute | Usually the database. The worker keeps trying by itself |
| `queue` | A message has waited for over a minute | Look at the worker's log |
| `failed-jobs` | A message failed several times | See docs/queue-recovery.md |
| `limits` | No daily limits are set, so every message is refused | Run `infra/limits.sql` in Supabase's SQL editor |
| `backup` | No backup for 13 hours | `docker compose logs --tail 50 backup` |

Logs hold times and codes only, never customer data.

## Update
1. Merge to `main` with all checks green, then `git pull` on the server.
2. Make a backup: `docker compose exec backup sh /usr/local/bin/backup.sh once`
3. New files in `supabase/migrations`? Run step 1.2 again. Migrations only add, so the running version keeps working.
4. `docker compose up -d --build`, then check `/healthz`.

**Going back:** `git switch --detach` to the earlier commit and repeat the last step. Never undo a migration: write a new one.

## Restore
Only into a new, empty Supabase project. The script refuses any other.
1. Create the project as in step 1, but **do not** push migrations. The backup brings them.
2. On a computer you trust, with Docker and this repository, make a folder `work` that only you can open (`mkdir -m 700 work`). Put in it, owned by you: the backup, its `.sha256` file, `crm-backup-key.txt`, the new project's certificate as `ca.crt`, and its database password in a file `password`. Leave free space for the opened backup. Then:
   ```
   docker build -f infra/Dockerfile --target backup -t crm-backup .
   docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/work:/work" \
     -e PGHOST=HOST -e PGPORT=5432 -e PGDATABASE=postgres -e PGUSER=postgres.NEWPROJECT \
     -e PGPASSWORD_FILE=/work/password -e PGSSLMODE=verify-full -e PGSSLROOTCERT=/work/ca.crt \
     crm-backup sh /usr/local/bin/restore.sh /work/FILE.dump.age /work/crm-backup-key.txt
   ```
   Delete the folder `work` afterwards.
3. Keep the new project isolated. Use matching, updated restore and worker images. During import, the administrator owns an empty schema named crm_restore_incomplete. If that remains, the restore failed. Do not remove it or use this project. Investigate and retry into a fresh empty project.
4. Give `crm_worker` and `crm_backup` new passwords, change `infra/.env` and the secrets to the new project, then `docker compose up -d --build`.
5. A successful import renames the marker to crm_restore_hold. The updated worker reports HTTP 503 with restore-hold and skips all rounds including cleanup. Inspect the restore report, data, identity and access checks, pending messages, campaigns and opt-outs before resuming. Old workers, manual SQL and other entry points are outside this guard.
   Run `psql -X -v ON_ERROR_STOP=1 -f infra/restore-review.sql` against the isolated destination using the same database role that restored it and a verified TLS connection. Check the destination before running. The report counts pending, in-flight and unconfirmed replies and campaign recipients by workspace. An empty result cannot prove safe release. It excludes later changes, scheduled automations and pending webhook work.
6. **Only for an isolated synthetic practice restore**, after review, the database administrator may run `DROP SCHEMA crm_restore_hold RESTRICT;` on the restored database. The worker retries automatically. Verify health and a single synthetic reply. Never release a live queue using this procedure.
7. Everybody signs in again. Passwords and authenticators stay the same.

**Changes made after the backup are lost**, also a STOP, an erased lead or a deleted account. Keep live sending disabled until an independent record of later opt-outs, erasures and delivery outcomes has been reconciled. Uncertain messages must remain held (K-036).

## If something goes wrong
- **Stop all sending:** `docker compose stop worker`. People can still read and export.
- **A password or key leaked:** set a new one in Supabase, replace the file in `secrets`, `docker compose up -d --force-recreate`. End all sessions in Supabase if sign-in may be affected.
- **Personal data may have been seen by others:** stop the worker, keep the logs, write down times, and ask a lawyer the same day about the duty to report.

## Android and iPhone
A store build names the server while building: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_APP_NAME` and `EXPO_PUBLIC_SITE_URL`. The build stops when one is missing or wrong. The store also asks for the privacy and delete-account addresses above. The app name, icon, signing key and store account are still to be chosen by the owner. Never publish the test app.
