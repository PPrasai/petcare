# Deploying petcare.pprasai.io

## How it works

1. A push to `main` runs **ci**, which runs `pnpm verify`.
2. If ci passes, **deploy** builds two images:
   - `petcare-api`: Node + Fastify.
   - `petcare-web`: Caddy serving the PWA, forwarding `/api` and `/cal` to the API.

   Both are tagged with the commit SHA and pushed to GHCR (private).

3. deploy then connects to the VPS over SSH as `petcare-ci` and sends `deploy <sha>`. The VPS script:
   - pulls the images, using the job's own GitHub token, which is sent over the SSH connection, expires when the job ends and is never stored;
   - refuses the deploy if the image's `compose.yaml` is not the copy you approved ([Approving a compose change](#approving-a-compose-change));
   - starts the stack in `/opt/pprasai/projects/petcare`;
   - waits for `/api/ready`.

   If the stack isn't ready within 90 s, it prints the API logs and **rolls back** to the previous commit.

4. The workflow smoke-tests `https://petcare.pprasai.io/api/health`.

Pull requests that change the images only build them, so a broken Dockerfile shows up before merge.

**Where to watch:** GitHub → Actions → `deploy`. Each run shows the commit it deployed.

**Rolling back:** open an older successful `deploy` run and choose **Re-run jobs**. That redeploys its commit. **Run workflow** redeploys the current `main`.

```
internet ─TLS─> host Caddy (petcare.pprasai.io) ─> 127.0.0.1:8002
                 └─ web container (Caddy :8080) ─ /api, /cal ─> api container (127.0.0.1:3000)
                                                               └─ shared network: postgres, redis
```

### The CI user

`petcare-ci` sits next to your `pprasai` (admin) and `deploy` (site) users. Following the one-key-per-role rule from `docs/VPS-SETUP.md`, it gets its own key, `ci@petcare.pprasai.io`.

- It isn't in the `sudo` or `docker` groups.
- Its key is pinned to a wrapper that accepts only `deploy <40-character sha>`.
- The wrapper runs `/usr/local/bin/petcare-deploy` as root, the single command its sudo rule allows.

A leaked key can redeploy an existing commit of this repo, and nothing else. The `deploy` user is untouched.

## One-time setup

- `PS>` lines run in PowerShell on your PC, from `D:\aeom projects\petcare`. Until PR #1 is merged, use `D:\aeom projects\petcare-cicd` instead.
- `$` lines run on the VPS after `ssh pprasai`.
- `=#` lines run inside `psql`.

### 1. Database and role

```bash
$ sudo docker exec -it shared-postgres-1 psql -U postgres
```

Check whether they already exist. They do if `petcare` was in `PROJECT_DBS` when Postgres was first created.

```sql
=# \du petcare
=# \l petcare
```

- **Both exist:** use the password from `PROJECT_DBS` in `/opt/pprasai/infra/.env`, or set a new one with `\password petcare`.
- **Neither exists:**

  ```sql
  =# CREATE ROLE petcare LOGIN;
  =# \password petcare
  =# CREATE DATABASE petcare OWNER petcare;
  =# REVOKE ALL ON DATABASE petcare FROM PUBLIC;
  =# \c petcare
  =# REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  =# ALTER SCHEMA public OWNER TO petcare;
  =# \q
  ```

`\password` asks twice without echoing and doesn't save the password to history. Any characters are fine except a single quote (`'`).

To **change** the password later, run `\password petcare` the same way, then update `PGPASSWORD` in step 4.

### 2. CI key (on your PC)

You already have `$env:USERPROFILE\.ssh\ci@petcare.pprasai.io` and its `.pub`. If not:

```powershell
PS> ssh-keygen -t ed25519 -f $env:USERPROFILE\.ssh\ci@petcare.pprasai.io -C "ci@petcare.pprasai.io"
```

Unlike your admin and deploy keys, this key must have **no passphrase**, because GitHub can't type one. To check, run:

```powershell
PS> ssh-keygen -y -f $env:USERPROFILE\.ssh\ci@petcare.pprasai.io
# expect: a line starting "ssh-ed25519 …" printed straight away. If it asks for a passphrase, remove it:
PS> ssh-keygen -p -f $env:USERPROFILE\.ssh\ci@petcare.pprasai.io
# enter the old passphrase, then press Enter twice for an empty one
```

The private key (the file without `.pub`) goes **only** to GitHub, in step 6. Never copy it to the VPS.

### 3. CI user on the VPS

Upload the two scripts, `compose.yaml` and the **public** key, then run the setup script:

```powershell
PS> scp deploy\bootstrap-vps.sh deploy\deploy.sh deploy\compose.yaml pprasai:
PS> scp $env:USERPROFILE\.ssh\ci@petcare.pprasai.io.pub pprasai:ci.pub
PS> ssh -t pprasai "sudo bash bootstrap-vps.sh ci.pub && rm bootstrap-vps.sh deploy.sh compose.yaml ci.pub"
# -t gives sudo a terminal so it can ask for your pprasai password
# expect: "Added petcare-ci to AllowUsers in /etc/ssh/sshd_config.d/00-hardening.conf" and "Done."
```

The script:

- creates `petcare-ci`;
- installs `/usr/local/bin/petcare-deploy`, its SSH wrapper and the approved `compose.yaml`;
- adds the sudo rule;
- creates `/opt/pprasai/projects/petcare` (root-only);
- appends `petcare-ci` to `AllowUsers`, after checking the SSH config with `sshd -t`.

It's safe to run again.

Check it, in a **new** window, keeping the old one open:

```powershell
PS> ssh pprasai "echo admin ok"
# expect: admin ok
PS> ssh -o IdentitiesOnly=yes -i $env:USERPROFILE\.ssh\ci@petcare.pprasai.io petcare-ci@<VPS IP> deploy nope
# expect: usage: deploy <commit-sha>   (the key works and can do nothing else)
```

`<VPS IP>` is the `HostName` in your `%USERPROFILE%\.ssh\config`.

### Approving a compose change

`compose.yaml` decides what the containers may reach on the server, and the deploy runs it as root. The server therefore keeps its own copy, `/opt/pprasai/projects/petcare/compose.approved.yaml`. A deploy whose `compose.yaml` differs by even one character is refused before anything changes, and the site stays on the running version.

When a pull request changes `deploy/compose.yaml`, read that change. After the merge, on `main`, from your PC:

```powershell
PS> scp deploy\compose.yaml pprasai:/tmp/petcare-compose.yaml
PS> ssh -t pprasai "sudo install -m 600 -o root -g root /tmp/petcare-compose.yaml /opt/pprasai/projects/petcare/compose.approved.yaml && rm /tmp/petcare-compose.yaml"
```

Then run the deploy again. Always take the file from `main`, never from an image or from the text of a refused deploy.

To update the deploy script itself, install the approved `compose.yaml` first, then:

```powershell
PS> scp deploy\deploy.sh pprasai:/tmp/deploy.sh
PS> ssh -t pprasai "sudo install -m 755 -o root -g root /tmp/deploy.sh /usr/local/bin/petcare-deploy && rm /tmp/deploy.sh"
```

### 4. Secrets file

```bash
$ sudo install -m 600 -o root -g root /dev/null /opt/pprasai/projects/petcare/.env
$ sudo nano /opt/pprasai/projects/petcare/.env
```

Required:

```
DATABASE_URL=postgres://petcare@postgres:5432/petcare
PGPASSWORD='<password from step 1>'
REDIS_URL=redis://:<REDIS_PASSWORD from /opt/pprasai/infra/.env>@redis:6379
BETTER_AUTH_SECRET=<output of: openssl rand -hex 32>
```

- **Database password:** it goes in `PGPASSWORD`, not in the URL. The Postgres driver reads `PGPASSWORD` whenever the URL has no password. Keep the single quotes: they stop Docker Compose from treating `$` as a variable.
- **Redis password:** the Redis client only takes it inside `REDIS_URL`. Percent-encode any character other than letters and digits: `@` → `%40`, `#` → `%23`, `$` → `%24`, `/` → `%2F`, `:` → `%3A`, `%` → `%25`.

To see the Redis password without printing the rest of the file:

```bash
$ sudo grep '^REDIS_PASSWORD=' /opt/pprasai/infra/.env
```

Added later:

- Sign-in providers (Google, GitHub, Microsoft): see step 7.
- Web push: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT=mailto:<you>`.
- Emergency QR shown again: set `EMERGENCY_LINK_KEY` to the line `cli link-key` prints (32 bytes, base64url). Keep it: with a new key, printed tags still work, but each QR is hidden until a new link is made. Without it, a new link is shown once.

All other keys have production defaults. `compose.yaml` sets `APP_ORIGIN`, `PORT`, `FILES_DIR` and `TRUST_PROXY`.

`ship-app.ps1` resets every `.env` under `/opt/pprasai` to root-only (600), which is what this file needs anyway.

### 5. Caddy

Uncomment the `petcare.pprasai.io` block in `D:\pprasai.io\deploy\Caddyfile`, then install it as in `docs/VPS-SETUP.md` step 10:

```powershell
PS> scp D:\pprasai.io\deploy\Caddyfile pprasai:~/Caddyfile
```

```bash
$ sudo install -m 644 -o root -g root ~/Caddyfile /etc/caddy/Caddyfile && rm ~/Caddyfile
$ sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
$ sudo systemctl reload caddy
```

DNS is already covered by the wildcard record. Until the first deploy, the site answers 502. That's expected.

### 6. GitHub secrets and variables (on your PC)

```powershell
PS> gh secret set DEPLOY_SSH_KEY -R PPrasai/petcare --body (Get-Content $env:USERPROFILE\.ssh\ci@petcare.pprasai.io -Raw)
PS> ssh-keyscan -t ed25519 <VPS IP> | gh secret set DEPLOY_KNOWN_HOSTS -R PPrasai/petcare
PS> gh variable set DEPLOY_HOST -R PPrasai/petcare --body "<VPS IP>"
PS> gh variable set DEPLOY_ENABLED -R PPrasai/petcare --body true
```

SSH is on port 22, so `DEPLOY_PORT` isn't needed. If you ever move it, set `DEPLOY_PORT` and add `-p <port>` to `ssh-keyscan`.

GitHub now holds the private key, and you can delete your local copy if you like. To rotate it, generate a new key and repeat steps 2, 3 and 6.

**First deploy:** go to GitHub → Actions → `deploy` → **Run workflow**. When it's green, open https://petcare.pprasai.io.

### 7. Sign-in providers (Google, GitHub, Microsoft)

The first deploy works without these, because email + password sign-in is on by default. They are still part of the product, and they matter for one more reason: **there is no email in v1**. A user who forgets their password can recover only through a linked Google, GitHub or Microsoft account, or by asking you to run `pnpm --filter api cli reset-link <email>` on the server. So set up at least one before inviting real users.

Each provider turns on only when both its ID and secret are in `.env`. The sign-in page shows only the providers that are on. Every provider uses the same callback pattern:

```
https://petcare.pprasai.io/api/auth/callback/<google|github|microsoft>
```

**GitHub** (easiest):

1. Go to your profile picture → **Settings** → **Developer settings** (bottom of the left sidebar) → **OAuth Apps** → **New OAuth App**. The direct link is https://github.com/settings/applications/new.
2. Fill in:
   - Application name: `PetCare`
   - Homepage URL: `https://petcare.pprasai.io`
   - Authorization callback URL: `https://petcare.pprasai.io/api/auth/callback/github`
3. Choose **Register application**, then **Generate a new client secret**.
4. Copy the client ID and secret into `.env` as `AUTH_GITHUB_CLIENT_ID` and `AUTH_GITHUB_CLIENT_SECRET`.

**Google:**

1. Go to https://console.cloud.google.com, create a project named `petcare`, then open **Google Auth Platform**.
2. Under **Branding**, set the app name `PetCare`, your support email and the home page `https://petcare.pprasai.io`.
3. Under **Audience**, choose **External**, then **Publish app**. While it's in "Testing", only the test users you list can sign in. The app asks only for name, email and profile picture, so Google doesn't require a review.
4. Under **Clients**, choose **Create client** → **Web application**, and fill in:
   - Authorized JavaScript origins: `https://petcare.pprasai.io`
   - Authorized redirect URIs: `https://petcare.pprasai.io/api/auth/callback/google`
5. Copy the client ID and secret into `.env` as `AUTH_GOOGLE_CLIENT_ID` and `AUTH_GOOGLE_CLIENT_SECRET`. Google shows the secret only once, so save it in your password manager as well.

**Microsoft:**

1. Go to https://entra.microsoft.com → **App registrations** → **New registration**. If it asks you to create a directory or tenant, the free one is enough.
2. Fill in:
   - Name: `PetCare`
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**. This matches the default `AUTH_MICROSOFT_TENANT_ID=common`.
   - Redirect URI: platform **Web**, `https://petcare.pprasai.io/api/auth/callback/microsoft`
3. Copy the **Application (client) ID** from the Overview page.
4. Under **Certificates & secrets**, choose **New client secret** and copy its **Value**, not its ID.
5. Put them in `.env` as `AUTH_MICROSOFT_CLIENT_ID` and `AUTH_MICROSOFT_CLIENT_SECRET`.
6. Microsoft secrets expire after at most 24 months. Put a renewal reminder in your calendar.

**Apple** stays off: it needs a paid Apple Developer membership ($99/year).

After editing `.env`, apply the change (below). Then check which providers are on:

```powershell
PS> curl.exe -s https://petcare.pprasai.io/api/config
# expect: "providers":["github","google",...] listing the ones you configured
```

### Applying `.env` changes

Docker Compose doesn't notice edits to `.env` on its own, so recreate the containers on the current version:

```bash
$ sudo bash -c 'cd /opt/pprasai/projects/petcare && PETCARE_TAG=$(cat .deployed-tag) docker compose up -d --force-recreate'
```

GitHub → Actions → `deploy` → **Run workflow** does the same thing, but for the current `main`.

## Checking it by hand

```bash
$ sudo docker compose -p petcare ps
$ sudo docker compose -p petcare logs --tail 100 api
$ sudo cat /opt/pprasai/projects/petcare/.deployed-tag
```

## Notes

- **Images:**
  - The API image runs the TypeScript sources through `tsx` with the full workspace installed. That's simple and correct, but large.
  - A slimmer single image, with the API serving the PWA itself, is planned for slice 18. When it lands, update this folder and keep the interface `petcare-deploy <sha>`.
- **Observability:** the stack has an `lgtm` service (Grafana, Loki, Tempo, Prometheus in one container, image `ghcr.io/pprasai/petcare-lgtm`, built from `deploy/Dockerfile` target `lgtm` with the collector config, dashboards and alerts baked in). The first deploy that includes it pulls that new image (about 1 GB), so it takes a little longer.
  - **Reading logs and traces.** Grafana is published only on `127.0.0.1:3102`; no OTLP port is published, and the collector sits on the compose network `petcare-telemetry`, which only the API and lgtm join. From your machine:

    ```bash
    $ ssh -L 3102:127.0.0.1:3102 pprasai
    ```

    Open http://localhost:3102 and sign in as `admin` with `GRAFANA_ADMIN_PASSWORD` from the VPS `.env` (default `admin`; set it, see `.env.example`). Then Explore:
    - Tempo, search by span name: `{ name =~ "pwa.update.*" }` (also `{ name = "boot.reload_recovered" }`). Attributes: `found_by`, `waiting_found`, `takeover_ms`, `worker_state`, `worker_script`, `standalone`, `user_agent`. A Reload that did nothing shows `pwa.update.apply` followed by `pwa.update.timeout` and no `pwa.update.takeover`.
    - Loki, API errors: `{service_name="petcare-api"} | json | level >= 50`. One request: `{service_name="petcare-api"} | json | trace_id="<id from a span>"`.

  - **What is sent.** The API exports traces, metrics and its pino logs (redacted, never request bodies). The browser sends spans through the API relay; `pwa.*`, `boot.*` and error spans are always sent, other browser spans follow `VITE_OTEL_SAMPLE_RATIO` (default 1). Nothing is sent while the demo is open. A down collector never blocks the API; telemetry is dropped.
  - **Cost.** The container is capped at 1 GB of RAM (`mem_limit`), about 0.5 to 1 GB in use; the VPS has about 6.5 GB free. Data lives in the volume `petcare-lgtm-data`. No retention is configured, so the components keep their defaults (Prometheus 15 days, Tempo about 14 days; Loki sets no limit, so it grows until pruned); check `docker system df -v` now and then.
  - **Off switch.** Set `OTEL_SDK_DISABLED=true` in `.env` and recreate the stack to stop the export.
- **Backups:**
  - Uploaded files live in the Docker volume `petcare-files`. `infra/backup.sh` backs up databases only.
  - Add the volume to the backup before real data goes in.
