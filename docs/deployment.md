# Deployment

Adiunkt runs on Cloudflare Workers. Each inbox has a SQLite Durable Object for Pi sessions and tasks.
Use a test repository and mailbox for the first deployment.

## GitHub

[Register Adiunkt once](https://github.com/settings/apps/new?name=adiunkt-palestra&url=https%3A%2F%2Fadiunkt.palestra.sh&public=true&webhook_active=false&contents=write&pull_requests=write&checks=read&statuses=read&deployments=read) and allow installation on other accounts.
Disable webhooks. Grant write access to contents and pull requests and read access to checks,
commit statuses and deployments. Each owner installs the app on **Only select repositories**.

Store the numeric App ID and generated PEM key only on the private `adiunkt-github` Worker.
Keep the key outside the checkout. Rotate it by uploading the replacement before revoking the old key.

The private GitHub Worker stores inbox settings in a SQLite Durable Object.
One installation can serve several inboxes. Each grant pins a repository and installation.
Token renewal verifies the installation and requests access to that repository alone.

Require checks on `main`, prohibit direct pushes and bypasses, and enable squash merges.
Treat build scripts and dependencies as untrusted. Keep secrets out of PR builds and limit CI tokens to read access.
Publication merges a reviewed PR after successful checks. Configure deployment from `main`.
All inboxes discover GitHub deployments for the exact revision. Browser Run accepts
`vercel.app` from Vercel and `fly.dev` from Fly or GitHub Actions. Without a trusted pair
of preview and production URLs, verification uses the diff and available evidence.
PR-only inboxes disclose missing checks. Publishing still requires successful checks.

## Cloudflare

Create queues `adiunkt-jobs` and `adiunkt-failed`, and private R2 bucket `adiunkt-previews`.
Restrict queue producers to this Worker. Set retention for screenshots under `verified/`.
Enable Browser Run, Email Routing and outbound Email Service.

Export variables before deploying.
Leave `ADIUNKT_LIVE` unset during initial setup.

| Variable          | Value                                                          |
| ----------------- | -------------------------------------------------------------- |
| `ORIGIN`          | Permanent HTTPS origin without a trailing slash                |
| `ADIUNKT_BILLING` | `deepseek`, `openai` or `anthropic`. Unset disables inference. |

```sh
nubx cf auth login
nubx cf deploy --mode github
nubx cf workers secrets update GITHUB_APP_ID --worker adiunkt-github
nubx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker adiunkt-github --type secret_text < /path/to/private-key.pem
nubx cf deploy
nubx cf workers secrets update ADMIN_EMAIL --worker adiunkt
```

Store one project API key on `adiunkt` with `nubx cf workers secrets update OPENAI_API_KEY --worker adiunkt`
or `nubx cf workers secrets update ANTHROPIC_API_KEY --worker adiunkt`. Set `ADIUNKT_BILLING` to match.
For DeepSeek, use `nubx cf workers secrets update DEEPSEEK_API_KEY --worker adiunkt`
and `ADIUNKT_BILLING=deepseek`. There is no provider fallback.

All mailboxes share a $5 UTC calendar-month limit for DeepSeek Flash in the shared budget ledger.
Each turn reserves a full context and 16,384 output tokens at peak prices before dispatch.
Reported usage releases the unused amount. Failed or unmetered calls retain the reservation.
Check [rates](https://api-docs.deepseek.com/quick_start/pricing) before enabling or updating Flash.
This limit excludes taxes and use outside Adiunkt.
Keep personal subscriptions and OAuth sessions out of Worker storage.

For prepaid Claude usage, choose a separate Console organization with auto-reload off.
Check its balance and billing arrangement before activation. Invoiced accounts can accrue overages.
Restrict access to Worker secrets and Durable Objects, which hold mail, project content and session data.

Bind the Worker to the custom domain at `ORIGIN`. Rate-limit `/auth/*`.
Route the dedicated mail subdomain’s catch-all to `adiunkt` once. Remove conflicting exact routes after migration. Keep the parent domain’s mail records intact. Verify that Email Routing preserves the full
envelope recipient and supplies a single trusted `mx.cloudflare.net` authentication result with
DKIM and DMARC passes. Reject upstream mail that can inject this header.

PR-only inboxes can accept Cloudflare Email Sending submissions from explicitly listed
addresses on their own mail subdomain. For generated return paths on `cf-bounce`, require SPF
for the return path, DKIM for the inbox domain and DMARC for the visible sender domain.
Review inboxes and the administrator still require the exact envelope sender.

## Administrator

Set `ADMIN_EMAIL` to the global administrator. This address can use every inbox. Regular changes stay with the requester.
The administrator takes over the tested PR for site-wide outages, near-total catalog loss,
irreversible data loss or serious security risks. The requester gets the outcome by email.
Previous approvals cannot publish an escalated PR. Without an administrator it stays blocked.

For Astro catalogs, Adiunkt checks for an empty or missing homepage, product route or catalog, and a drop of
at least 80% in product slug count from a baseline of five or more. Other impacts rely
on the preview audit. This gate controls publication. PR builds still run before review.

## Passkeys

Deploy with `ADIUNKT_LIVE=yes nubx cf deploy`. Open `/admin` and request the first
passkey link. It goes to `ADMIN_EMAIL` and expires in 15 minutes. Registration
disables this bootstrap route. Invitations and credentials live in SQLite.

Browser sessions last 14 days. Removing a sender from an inbox revokes access to
that inbox. A sender with a passkey can edit instructions at `/settings` and change
the emoji on the board. Only administrators can change grants or invite devices.
Keep a backup of the administrator passkey.

## Email

Address the agent in To or Cc. Replies and attachments go to the sender and the current
visible recipients, including guests. Reply privately to drop the group. Bcc delivery stays private.
Cloudflare accepts up to 50 recipients including the sender.

Only authenticated senders on the inbox allowlist and the administrator can start work. Group mail omits private board links
and tagged reply addresses. For a decision, the requester must reply to the review message
itself. Other authorized participants can ask follow-up questions or start a separate task.
The agent uses up to 5,000 characters of thread context for 30 days.

Protect authorized mailboxes with MFA. An email reply can authorize publication independently of a passkey.
The model interprets approval and checks conditions against the diff. Test conditional replies,
quoted messages and requests to wait before granting production access.
Keep tagged reply addresses private. Test a request, a follow-up and a rejection before enabling more senders.

Send plain text up to 12,000 characters, without attachments. Messages above 500 KB are rejected.
Check `adiunkt-failed` and the PR before retrying a failed delivery.

## Local inspection

Set `ADIUNKT_WEB=yes` when building and deploying. Enable local inspection when
registering an inbox. The same image handles projects with a root `package.json`
and exactly one of `bun.lock` or `package-lock.json`. Use public npm dependencies.
Private registries, workspaces and dependencies that need install scripts are unsupported.

Each inspection boots a fresh container. Each inbox keeps one [immutable snapshot](https://developers.cloudflare.com/containers/guides/snapshots/)
of installed dependencies. A change to the repository, container image, manifest or lockfile
invalidates it. Snapshots expire after 30 days without a restore.

On a miss, Adiunkt reads the manifests at the pinned revision, disables lifecycle scripts
and allows only npm tarball downloads through a [Cloudflare intercept](https://developers.cloudflare.com/containers/configuration/outbound-traffic/#change-policies-at-runtime).
It closes registry access and discards the install directory before taking the snapshot.
The checkout, edits, setup scripts and browser run afterwards, offline.
Trial edits cannot change the manifest or lockfile.

Workers Logs records `preview` events with `cache` (hit, miss, rebuild or unavailable),
`startupMs`, `saveMs`, snapshot `bytes` and total `elapsedMs`. Compare startup times
for the same inbox. A failed restore consumes a start and retries from the image if
budget remains. A failed save leaves the current preview usable.

The runner calls `dev` with `--host 127.0.0.1 --port 6174`, or `start-web` with
`--port 6174`. For custom startup add either script to the project’s `package.json`.

```json
{
  "scripts": {
    "adiunkt:setup": "node scripts/seed.js",
    "adiunkt:preview": "vite --host $HOST --port $PORT"
  }
}
```

`adiunkt:setup` runs offline after edits, once per inspection, with a 30-second timeout.
`adiunkt:preview` replaces the default server. Both receive `HOST` and `PORT`.
Use disposable data. A deployment-wide JSON profile in `ADIUNKT_WEB` can still set
`command`, `port` and `env`. An explicit command takes precedence over project scripts.
In `env`, `$TEMP`, `$RANDOM` and `$ORIGIN` expand to a temporary path, UUID and local origin.
Never put credentials in the shared profile.

Each inspection uses the pinned GitHub archive,
proposed edits and Chromium. The agent can inspect a route, interact, measure elements
and choose up to four JPEG or WebM attachments. The media store expires after 14 days.
Email copies and Pi sessions have independent retention.

Containers run for at most three minutes per start. All inboxes share up to
200 starts in 32 days and each message gets six attempts. Failed attempts count.
[Container charges](https://developers.cloudflare.com/containers/platform/pricing/) are separate from Browser Run.

## Browser Run budget

Adiunkt reserves three minutes per browser launch, including failures and retries.
The shared ledger admits 1,100 launches in any rolling 32 days.
At [$0.09 per browser hour](https://developers.cloudflare.com/browser-run/pricing/),
55 reserved hours cost at most $4.95 at list price before included hours.
The one-minute deadline leaves two minutes for cleanup and idle expiry.
Unused time stays reserved. Exhaustion blocks publication and leaves the PR open.

This application limit covers one Durable Object. Keep its storage across deployments.
Check Cloudflare billing separately for actual session duration, concurrent browsers,
other workloads and plan fees. Cloudflare imposes no maximum lifetime on active sessions.

## Inboxes

1. Grant the GitHub App access to a selected repository now or after registration.
2. Sign in with the administrator passkey at `/admin`. Enter a mailbox name, `owner/repo`, allowed senders and optional instructions. The address uses the host of `ORIGIN`.
3. Choose PR handoff or publication after approval. Choose local inspection for supported projects. Repository, installation, inspection mode and publication policy stay pinned to the inbox.
4. Save. To enroll a sender’s passkey, select their address and share the single-use invitation privately. It expires in 15 minutes. Email approval also works without a passkey.

An inbox stays inactive until GitHub confirms the installation. Grant access, then
select **Sprawdź dostęp i aktywuj skrzynkę** and save at `/admin`. No redeploy is required.
For a new address, use a dedicated subdomain catch-all or add an exact route to `adiunkt`.

Pause an inbox or edit its senders and instructions at `/admin`. Paused inboxes reject new mail. Already running work may finish. Queued mail retries every 15 minutes while paused. After the retry limit, recover it from the dead-letter queue.

### Migration

For the three original Workers, drain the queues and export any secondary session histories.
Run CI on `main`. The first run deploys the private broker with its old entrypoints
and stops before switching the public Worker if the sender lists are missing.

In the broker’s SQLite Durable Object (`Directory`, object name `inboxes`), insert
the three lists together. Replace the example addresses. The administrator already
has access to every inbox.

```sql
INSERT INTO cutover (id, senders) VALUES (1, '{
  "poppy": ["one@example.org"],
  "muminek": ["two@example.org"],
  "mussel": ["three@example.org"]
}');
```

Rerun CI on `main`. The broker checks each repository independently and imports
unverified inboxes as inactive. It saves the inboxes and clears the staged addresses
in one transaction. CI reads only the import status. Correct invalid sender lists
while `ready = 0`. After import, edit senders at `/admin`.

The original Poppy object keeps its history and review links. Secondary histories
stay with their original Workers. Poppy retains review and publication rights.
Muminek and Mussel open pull requests.

Verify the boards and sign in at `/admin` to enroll passkeys. Redirect the secondary
mail routes to `adiunkt` before retiring the old Workers. Remove the old repository
and sender secrets after cutover.
Keep `ADMIN_EMAIL`, the provider key, `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`.

## Task history

The queue sends a receipt for each accepted message before calling the model.
A failed send retries with the job. The journal stores outbound message IDs for
delivery checks in Cloudflare. Direct replies include a private link to
`/tasks/{agent}`. Links expire after 30 days.
Anyone with a link can see that sender’s board. Moving cards changes the layout until
the next status change. Approval still requires a passkey or an authenticated email.

Workers Logs records task prefixes, stage, attempts, elapsed milliseconds and cumulative
DeepSeek usage. Match the first 16 characters of a task ID. Costs use peak rates in
billionths of a US dollar. Missing usage makes the estimate incomplete.

Sign in with the administrator passkey at `/` and download `/sessions/{agent}`
for a registered inbox. Filter with `?task=<id>`. Pass a non-null
`next` as `after` to fetch the next page. Group by task and order by sequence.
Use the final stage totals for comparisons. A PR handoff ends tracking on GitHub.

Each agent keeps its own SQLite history without automatic expiry. It includes accepted
message text, model inputs and responses, task events and sent answers. Exports can
contain private source code and personal data. Keep them private and obtain permission
before sharing or training. Images are counted, not embedded. Operational traces
expire separately.

## Agent identity

Sign in with a passkey. Select the emoji on
`/tasks/{agent}` to change its emoji.
Only the picker loads Polish search data from jsDelivr. The board and email
sender name use the saved Unicode character. Mail clients choose the profile image.

[Kanban](https://shadcnstudio.com/r/components/base-nova/kanban-01.json)
and [emoji picker](https://frimousse.liveblocks.io/r/emoji-picker) are adapted
from [Shadcn Studio](licenses/shadcn-studio.txt) and [Frimousse](licenses/frimousse.txt).

## Continuous deployment

Pushes to `hasparus/adiunkt` on `main` deploy both Workers through
the GitHub `production` environment once CI passes. The deployment uses DeepSeek
and enables the preview container. Pull requests run checks only.

Set the GitHub Actions repository secret `CLOUDFLARE_API_TOKEN` for the target account.
Grant edit access to Workers Scripts, Workers Containers and Queues. Restrict
the production environment to `main`. Keep application secrets on the Workers.
The job skips superseded commits and tags both Worker versions with the commit SHA.
Without the token, GitHub skips deployment. Run the CI workflow on `main` to deploy the current commit.
