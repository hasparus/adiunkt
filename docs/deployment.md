# Deployment

Poppy runs on Cloudflare Workers. Pi Durable stores sessions in a SQLite Durable Object.
Use a test repository and mailbox for the first deployment.

## GitHub

[Register Adiunkt once](https://github.com/settings/apps/new?name=adiunkt-palestra&url=https%3A%2F%2Fadiunkt.palestra.sh&public=true&webhook_active=false&contents=write&pull_requests=write&checks=read&statuses=read&deployments=read) and allow installation on other accounts.
Disable webhooks. Grant write access to contents and pull requests and read access to checks,
commit statuses and deployments. Each owner installs the app on **Only select repositories**.

Store the numeric App ID and generated PEM key only on the private `adiunkt-github` Worker.
Keep the key outside the checkout. Rotate it by uploading the replacement before revoking the old key.

Bind each agent to its own entrypoint on `adiunkt-github`.

| Entrypoint      | Broker secret          |
| --------------- | ---------------------- |
| `PoppyGitHub`   | `POPPY_REPOSITORIES`   |
| `MuminekGitHub` | `MUMINEK_REPOSITORIES` |
| `MusselGitHub`  | `MUSSEL_REPOSITORIES`  |

Set each broker secret with `nubx cf workers secrets update <NAME> --worker adiunkt-github`.
Each secret lists comma-separated `owner/repo` grants. Add repositories to both the GitHub
installation and the relevant secret. Omitting the target selects the first entry.
Each token covers one repository. Keep token caches separate per repository.

The website Worker pins its target with `REPOSITORY`. Use a separate deployment and storage
for each site so pending reviews stay attached to their original repository.

Require checks on `main`, prohibit direct pushes and bypasses, and enable squash merges.
Treat build scripts and dependencies as untrusted. Keep secrets out of PR builds and limit CI tokens to read access.
Poppy publishes by merging the PR. Configure production deployment from `main`.
With a local dev server, GitHub checks suffice. Without one, Poppy uses Browser Run and
expects reachable `vercel.app` URLs from `vercel[bot]` for both the PR and production.

## Cloudflare

Create queues `adiunkt-jobs` and `adiunkt-failed`, and private R2 bucket `adiunkt-previews`.
Restrict queue producers to this Worker. Set retention for screenshots under `verified/`.
Enable Browser Run, Email Routing and outbound Email Service.

Export variables before deploying Poppy.
Leave `ADIUNKT_LIVE` unset during initial setup.

| Variable          | Value                                                          |
| ----------------- | -------------------------------------------------------------- |
| `ORIGIN`          | Permanent HTTPS origin without a trailing slash                |
| `INBOX`           | Lowercase sender mailbox, up to 15 characters before `@`       |
| `ADIUNKT_BILLING` | `deepseek`, `openai` or `anthropic`. Unset disables inference. |
| `AGENT_NAME`      | Display name on the review page. Defaults to `adiunkt`.        |

```sh
nubx cf auth login
nubx cf deploy --mode github
nubx cf workers secrets update GITHUB_APP_ID --worker adiunkt-github
nubx cf workers secrets update GITHUB_APP_PRIVATE_KEY --worker adiunkt-github --type secret_text < /path/to/private-key.pem
nubx cf deploy
nubx cf workers secrets update SENDERS --worker adiunkt
nubx cf workers secrets update ADMIN_EMAIL --worker adiunkt
```

`SENDERS` is a comma-separated list of lowercase email addresses.
Store one project API key on `adiunkt` with `nubx cf workers secrets update OPENAI_API_KEY --worker adiunkt`
or `nubx cf workers secrets update ANTHROPIC_API_KEY --worker adiunkt`. Set `ADIUNKT_BILLING` to match.
For DeepSeek, use `nubx cf workers secrets update DEEPSEEK_API_KEY --worker adiunkt`
and `ADIUNKT_BILLING=deepseek`. There is no provider fallback.

All mailboxes share a $5 UTC calendar-month limit for DeepSeek Flash in Poppy's Durable Object.
Each turn reserves a full context and 16,384 output tokens at peak prices before dispatch.
Reported usage releases the unused amount. Failed or unmetered calls retain the reservation.
Check [rates](https://api-docs.deepseek.com/quick_start/pricing) before enabling or updating Flash.
This limit excludes taxes and use outside Adiunkt.
Keep personal subscriptions and OAuth sessions out of Worker storage.

For prepaid Claude usage, choose a separate Console organization with auto-reload off.
Check its balance and billing arrangement before activation. Invoiced accounts can accrue overages.
Restrict access to Worker secrets and Durable Objects, which hold mail, project content and session data.

Bind the Worker to the custom domain at `ORIGIN`. Rate-limit `/auth/*`.
Route `INBOX` and its plus-addresses to the Worker. Verify that Email Routing preserves the full
envelope recipient and supplies a single trusted `mx.cloudflare.net` authentication result with
DKIM and DMARC passes. Reject upstream mail that can inject this header.

## Administrator

Set `ADMIN_EMAIL` to one address in `SENDERS`. Regular changes stay with the requester.
The administrator takes over the tested PR for site-wide outages, near-total catalog loss,
irreversible data loss or serious security risks. The requester gets the outcome by email.
Previous approvals cannot publish an escalated PR. Without an administrator it stays blocked.

Poppy checks for an empty or missing homepage, product route or catalog, and a drop of
at least 80% in product slug count from a baseline of five or more. Other impacts rely
on the preview audit. This gate controls publication. PR builds still run before review.

## Passkeys

Deploy with `ADIUNKT_LIVE=yes nubx cf deploy`, then issue an invitation from a trusted administrator machine.

```sh
nub run invite https://poppy.example.org editor@example.org
nubx cf workers secrets update DEVICES --worker adiunkt --type secret_text < .devices.json
```

Share the single-use link privately outside email. It expires in 15 minutes.
Keep a backup of `.devices.json`. Each upload replaces the registry.
Repeat for another passkey. Synced passkeys can span devices.

Browser sessions last 14 days. To revoke a passkey and its sessions, remove its registry
entry and upload the registry again. Remove the address from `SENDERS` to revoke both web and email access.

## Email

Address the agent in To or Cc. Replies and attachments go to the sender and the current
visible recipients, including guests. Reply privately to drop the group. Bcc delivery stays private.
Cloudflare accepts up to 50 recipients including the sender.

Only authenticated senders in `SENDERS` can start work. Group mail omits private board links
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

Set up a separate Docker build context for each deployment. Copy a trusted revision’s
`package.json` and exactly one lockfile (`bun.lock` or `package-lock.json`) into an empty
`sandbox/deps/`. Rebuild when either file changes. The image installs without lifecycle scripts.

```sh
export ADIUNKT_WEB='{"command":["bun","run","dev","--host","127.0.0.1","--port","6174"],"port":6174}'
nubx cf build --mode muminek
```

Keep the variable set when deploying. The optional `env` map accepts test data.
`$TEMP`, `$RANDOM` and `$ORIGIN` expand to a temporary path, UUID and local origin.
Use disposable data only. The profile is visible to project code.

Each inspection starts a fresh offline Cloudflare Container with the pinned GitHub archive,
proposed edits and Chromium. The agent can inspect a route, interact, measure elements
and choose up to four JPEG or WebM attachments. The media store expires after 14 days.
Email copies and Pi sessions have independent retention.

Containers run for at most three minutes per start. Each mailbox reserves up to
200 starts in 32 days and each message gets six attempts. Failed attempts count.
[Container charges](https://developers.cloudflare.com/containers/platform/pricing/) are separate from Browser Run.

## Browser Run budget

Poppy reserves three minutes per browser launch, including failures and retries.
The Iramako Durable Object admits 1,100 launches in any rolling 32 days.
At [$0.09 per browser hour](https://developers.cloudflare.com/browser-run/pricing/),
55 reserved hours cost at most $4.95 at list price before included hours.
The one-minute deadline leaves two minutes for cleanup and idle expiry.
Unused time stays reserved. Exhaustion blocks publication and leaves the PR open.

This application limit covers one Durable Object. Keep its storage across deployments.
Check Cloudflare billing separately for actual session duration, concurrent browsers,
other workloads and plan fees. Cloudflare imposes no maximum lifetime on active sessions.

## PR-only mailboxes

Use `nubx cf deploy --mode muminek` or `nubx cf deploy --mode mussel`.
For each environment, create the two configured queues and set `INBOX`, `SENDERS`
and `REPOSITORY` as Worker secrets. Route only the exact mailbox. Deploy with
`ADIUNKT_LIVE=yes` after testing the GitHub installation and model access.

Each Worker owns its queue and task storage. The private `Drafting` binding on
`adiunkt` runs a fresh request without tools or conversation history. Test generation
from the deployed Worker before routing mail.

These mailboxes answer questions and propose source changes on branches off `main`.
Review CI and merge on GitHub. Each mailbox can enable local inspection independently.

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
for `poppy`, `muminek` or `mussel`. Filter with `?task=<id>`. Pass a non-null
`next` as `after` to fetch the next page. Group by task and order by sequence.
Use the final stage totals for comparisons. A PR handoff ends tracking on GitHub.

Each agent keeps its own SQLite history without automatic expiry. It includes accepted
message text, model inputs and responses, task events and sent answers. Exports can
contain private source code and personal data. Keep them private and obtain permission
before sharing or training. Images are counted, not embedded. Operational traces
expire separately.

## Agent identity

Sign in with the administrator passkey at `/`. Select the agent name on
`/tasks/poppy`, `/tasks/muminek` or `/tasks/mussel` to change its emoji.
Only the picker loads Polish search data from jsDelivr. The board and email
sender name use the saved Unicode character. Mail clients choose the profile image.

[Kanban](https://shadcnstudio.com/r/components/base-nova/kanban-01.json)
and [emoji picker](https://frimousse.liveblocks.io/r/emoji-picker) are adapted
from [Shadcn Studio](licenses/shadcn-studio.txt) and [Frimousse](licenses/frimousse.txt).
