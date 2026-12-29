# Deployment

Adiunkt runs as two Workers on your Cloudflare account. `adiunkt` receives the mail and serves the pages.
`adiunkt-github` is private and holds the GitHub App key and the inbox settings.

## GitHub App

[Register a GitHub App](https://github.com/settings/apps/new?webhook_active=false&contents=write&pull_requests=write&checks=read&statuses=read&deployments=read).
The link fills in the permissions and turns webhooks off. Pick your own name, and use your `ORIGIN` as the homepage URL.
Make the app public only if other accounts will install it.

Generate a private key and keep it outside the checkout. Then install the app with
**Only select repositories**. Adiunkt rejects installations that cover all repositories.

In each repository, require checks on `main`, prohibit direct pushes and bypasses, and enable squash merges.
Pull request builds run code the agent wrote, so keep secrets out of them and give CI tokens read access only.

## Cloudflare

You need a zone on Cloudflare and the Workers Paid plan. Outbound mail to unverified addresses requires it.

`ORIGIN` decides both the website and the mail domain. With `ORIGIN=https://agents.example.com`,
an inbox called `ivy` is `ivy@agents.example.com`.

Install dependencies, sign in and create the queues and the screenshot bucket:

```sh
nub install --frozen-lockfile
nubx cf auth login
nubx cf queues create --queue-name adiunkt-jobs
nubx cf queues create --queue-name adiunkt-failed
nubx cf r2 buckets create --name adiunkt-previews
```

Keep the bucket private. Incoming images use `mail/{inbox}/{sha256}` and remain available for follow-ups and replay until removed. Browser screenshots use `verified/`. This rule deletes them after 30 days
and replaces any lifecycle rules already on the bucket:

```sh
nubx cf r2 buckets lifecycle replace adiunkt-previews --rules \
  '[{"id":"screenshots","enabled":true,"conditions":{"prefix":"verified/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":2592000}}}]'
```

## First deploy

These variables are read at deploy time, so set them for every deploy:

| Variable          | Value                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------- |
| `ORIGIN`          | Permanent HTTPS origin without a trailing slash                                       |
| `ADIUNKT_BILLING` | `deepseek`, `openai` or `anthropic`. Unset disables inference.                        |
| `ADIUNKT_WEB`     | `yes` to run apps in a container. Needs Docker on the machine that deploys. Optional. |
| `ADIUNKT_LIVE`    | `yes` to accept mail. Leave it unset for now.                                         |

Deploy the GitHub Worker first, because the main one binds to it:

```sh
export ORIGIN=https://agents.example.com ADIUNKT_BILLING=deepseek
nubx cf deploy --mode github
nubx cf deploy
```

Then add the secrets. `cf` prompts for the values you don't pipe in.

```sh
nubx cf workers secrets update GITHUB_APP_ID --worker adiunkt-github --type secret_text
nubx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker adiunkt-github --type secret_text < /path/to/private-key.pem
nubx cf workers secrets update ADMIN_EMAIL --worker adiunkt --type secret_text
nubx cf workers secrets update DEEPSEEK_API_KEY --worker adiunkt --type secret_text
```

For another provider, store `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` instead of the DeepSeek key.
It has to match `ADIUNKT_BILLING`. Adiunkt never falls back to a different provider.

Add the host of `ORIGIN` to the `adiunkt` Worker as a
[custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), and rate-limit `/auth/*`.

## Mail

In the dashboard, under **Compute → Email Service**:

1. Onboard the host of `ORIGIN` in Email Sending. If it's a subdomain, [add it to Email Routing](https://developers.cloudflare.com/email-service/configuration/subdomains/) too.
2. Turn on **Subaddressing** in the Email Routing settings. Review emails use tagged reply addresses like `ivy+token@agents.example.com`, and decisions sent by email won't arrive without it.
3. Add a routing rule for each inbox address that sends to the `adiunkt` Worker.

Catch-all rules only work on an apex domain. On a subdomain, every new inbox needs its own rule.
A subdomain is still the safer choice, because it leaves the mail records of the parent domain alone.

Adiunkt accepts a message only if it has a single `mx.cloudflare.net` authentication result with
DKIM and DMARC passes. Reject upstream mail that can inject this header.

## Go live

```sh
ADIUNKT_LIVE=yes nubx cf deploy
```

Open `/admin` and request the first passkey link. It goes to `ADMIN_EMAIL` and expires in 15 minutes.
Once you register a passkey, this page asks for it instead. Keep a backup of that passkey.

The admin pages are in Polish. To add an inbox:

1. Enter a name, `owner/repo`, the allowed senders and optional instructions.
2. Under **Publikacja**, choose whether it stops at the pull request or merges after approval.
3. With `ADIUNKT_WEB` on, tick **Lokalny podgląd w kontenerze** if the project [can run in the container](#running-the-app).
4. Save, and add the routing rule for the address.

You can't change the repository, publication policy or preview mode of an existing inbox.

If the inbox stays inactive, the GitHub App can't see the repository. Install it there, tick
**Sprawdź dostęp i aktywuj skrzynkę** and save. The link next to that message points to
`github.com/apps/adiunkt`. Change it in `src/settings.ts` to use your own app.

Before you add more senders, send a request, a follow-up and a rejection. Before allowing merges,
also try conditional replies, quoted messages and requests to wait.

## Senders and administrators

Only the senders listed on an inbox and `ADMIN_EMAIL` can start work. To give a sender a passkey, select
their address at `/admin` and share the invitation privately. It works once and expires in 15 minutes.
Passkeys are optional, since senders can also approve by email. An email reply is enough to merge,
so protect these mailboxes with MFA.

Browser sessions last 14 days. Removing a sender from an inbox revokes their access to it.
Senders with a passkey can edit the instructions at `/settings` and change the emoji on the board.
Only the administrator can change grants or invite devices.

The administrator can use every inbox, and takes over a tested pull request when it risks a site-wide outage,
near-total catalog loss, irreversible data loss or a serious security problem. Earlier approvals no longer
count, and the requester gets the outcome by email. Without an administrator the pull request stays blocked.

For Astro catalogs, this happens when the homepage, product route or catalog goes missing or empty,
or when a catalog of five or more products loses at least 80% of them. Other risks depend on the model
reading the diff. This only guards merging. Pull request builds run before the review.

## Writing to an inbox

Put the agent in To or Cc. It replies to you and everyone visible on the message, up to 50 people including you.
Reply privately to drop the group. If you Bcc the agent, only you get the answer.

Send plain text up to 12,000 characters, without attachments. Messages over 500 KB are rejected.
The agent remembers up to 5,000 characters of a thread for 30 days.

Group mail leaves out private board links and tagged reply addresses. To approve or reject by email, the requester has to
reply to the review message itself. Other allowed senders on the thread can ask questions or start a separate task.

An inbox that only opens pull requests can also take mail sent through Cloudflare Email Sending from listed addresses on
its own domain. Those messages need SPF for the `cf-bounce` return path, plus DKIM and DMARC for the inbox domain.

## Previews

Adiunkt looks for a GitHub deployment of the exact revision and opens it in Browser Run.
It trusts `vercel.app` URLs from Vercel, and `fly.dev` URLs from Fly or GitHub Actions.
Without a preview and production pair, it checks the diff and whatever evidence it has.
Merging still requires passing checks.

### Running the app

With `ADIUNKT_WEB=yes`, Adiunkt can run a project in an offline container. The project needs a root `package.json`,
exactly one of `bun.lock` or `package-lock.json`, and public npm dependencies. Private registries,
workspaces and packages that need install scripts don't work.

It runs `dev` with `--host 127.0.0.1 --port 6174`, or `start-web` with `--port 6174`.
To use something else, add these scripts to the project:

```json
{
  "scripts": {
    "adiunkt:setup": "node scripts/seed.js",
    "adiunkt:preview": "vite --host $HOST --port $PORT"
  }
}
```

`adiunkt:setup` runs once per inspection, after the edits, with a 30-second timeout. `adiunkt:preview` replaces the server.
Both get `HOST` and `PORT` and run offline, so use disposable data.

Instead of `yes`, `ADIUNKT_WEB` can be a JSON profile with `command`, `port` and `env`, shared by every inbox.
Its command wins over the project's scripts. In `env`, `$TEMP`, `$RANDOM` and `$ORIGIN` expand to a temporary path, a UUID and the local origin.
Don't put credentials in it.

Dependencies are installed with lifecycle scripts off and network access limited to npm tarballs, then saved as a
[snapshot](https://developers.cloudflare.com/containers/guides/snapshots/). A new image, repository, manifest or lockfile
invalidates the snapshot, and it expires after 30 days without use. The checkout, edits and browser run
after network access is closed, and the agent can't edit the manifest or lockfile in a trial.

The agent can attach up to four screenshots or recordings to a reply. The originals expire after 14 days.

## Spending limits

All inboxes share these limits. They live in one Durable Object, so keep its storage across deployments.

| Resource      | Limit                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------- |
| DeepSeek      | $5 per calendar month (UTC)                                                                                      |
| Browser Run   | 1,100 launches in 32 days, at most $4.95 at [list price](https://developers.cloudflare.com/browser-run/pricing/) |
| App container | 200 starts in 32 days, 6 per message, 3 minutes each                                                             |

**OpenAI and Anthropic have no limit in Adiunkt.** Set one with the provider. With Claude, for example, use a separate
Console organization on prepaid credits with auto-reload off.

Before each DeepSeek call, Adiunkt reserves the price of a full context and 16,384 output tokens at peak rates, then
releases what the call didn't use. Failed and unmetered calls keep the reservation. The rates are in `src/budget.ts`,
so compare them with [DeepSeek's prices](https://api-docs.deepseek.com/quick_start/pricing) from time to time.

Each browser launch reserves three minutes, even if it fails. When the launches run out, merging stops and pull requests stay open.
Cloudflare bills containers, plan fees and other workloads separately.

## Operations

To pause an inbox, clear **Aktywna skrzynka** at `/admin`. It rejects new mail, work already running may finish, and
queued mail retries every 15 minutes. Messages that run out of retries land in `adiunkt-failed`.
Check that queue and the pull request before you resend anything.

Workers Logs has the stage, attempts and duration of each task, listed under the first 16 characters of its ID,
and the DeepSeek cost in billionths of a dollar. `preview` events show whether the dependency snapshot was used.
If a reply didn't arrive, look up its message ID from the journal in Cloudflare.

Direct replies link to a board at `/tasks/{agent}`. Anyone with the link can see that sender's tasks for 30 days.
Moving cards only changes the layout. Approving still takes a passkey or an authenticated email.

The administrator can download an inbox's history from `/sessions/{agent}`, or one task with `?task=<id>`.
If `next` isn't null, pass it as `after` to get the next page. See [Task replay](replay.md) for debugging with it.

This history never expires. It holds messages, model inputs and responses, and sent answers, so exports can contain
private code and personal data. Keep them private, and get permission before sharing them or training on them.
Limit who can read the Worker secrets and Durable Objects for the same reason.

To rotate the GitHub key, upload the new one before you revoke the old one.

## Deploying from CI

`.github/workflows/ci.yml` deploys both Workers when `main` passes, but only in `hasparus/adiunkt`. In a fork, change the
repository condition, `CLOUDFLARE_ACCOUNT_ID`, `ORIGIN`, `ADIUNKT_BILLING` and the sign-in page URLs.

Add a `CLOUDFLARE_API_TOKEN` repository secret that can edit Workers Scripts, Workers Containers and Queues.
Without it, the deploy is skipped. Restrict the `production` environment to `main`, and keep application secrets on the Workers.
