# Deployment

Poppy runs on Cloudflare Workers. Pi Durable stores sessions in a SQLite Durable Object.
Use a test repository and mailbox for the first deployment.

## GitHub and Vercel

[Register Adiunkt once](https://github.com/settings/apps/new?name=adiunkt-palestra&url=https%3A%2F%2Fadiunkt.palestra.sh&public=true&webhook_active=false&contents=write&pull_requests=write&checks=read&statuses=read&deployments=read) and allow installation on other accounts.
Disable webhooks. Grant write access to contents and pull requests and read access to checks,
commit statuses and deployments. Each owner installs the app on **Only select repositories**.

Store the numeric App ID and generated PEM key only on the private `adiunkt-github` Worker.
Keep the key outside the checkout. Rotate it by uploading the replacement before revoking the old key.

Bind each agent to its own entrypoint on `adiunkt-github`.

- `PoppyGitHub` grants access to `hasparus/iramako`.
- `MuminekGitHub` uses the `MUMINEK_REPOSITORY` secret.
- `MusselGitHub` accepts one of the comma-separated `owner/repo` entries in `MUSSEL_REPOSITORIES`. The first is the default.

Add a repository to both the GitHub installation and the corresponding Worker secret.
Each token covers one repository. Keep token caches separate per repository.

For another agent, add a trusted owner and repository in `src/repositories.ts` and a dedicated
entrypoint in `src/github-service.ts`. Bind the new Worker only to that entrypoint. Keep its
mailbox, sender list, storage and queue separate. Installing the app alone grants no agent access.

Require checks on `main`, prohibit direct pushes and bypasses, and enable squash merges.
Treat build scripts and dependencies as untrusted. Keep secrets out of PR builds and limit CI tokens to read access.
Configure Vercel to deploy previews for PRs and production from `main`.
Browser Run needs reachable `vercel.app` deployment URLs reported by `vercel[bot]` for both builds.

## Cloudflare

Create queues `adiunkt-jobs` and `adiunkt-failed`, and private R2 bucket `adiunkt-previews`.
Restrict queue producers to this Worker. Set retention for screenshots under `verified/`.
Enable Browser Run, Email Routing and outbound Email Service.

Configure these variables in `wrangler.jsonc`. Keep `LIVE` set to `no` during setup.

| Variable     | Value                                                    |
| ------------ | -------------------------------------------------------- |
| `ORIGIN`     | Permanent HTTPS origin without a trailing slash          |
| `INBOX`      | Lowercase sender mailbox, up to 15 characters before `@` |
| `MODEL`      | Model available to the account and the pinned Pi catalog |
| `AGENT_NAME` | Display name on the review page. Defaults to `adiunkt`.  |

```sh
./node_modules/.bin/wrangler login
./node_modules/.bin/wrangler deploy --config wrangler.github.jsonc
./node_modules/.bin/wrangler secret put GITHUB_APP_ID --config wrangler.github.jsonc
./node_modules/.bin/wrangler secret put GITHUB_APP_PRIVATE_KEY --config wrangler.github.jsonc < /path/to/private-key.pem
./node_modules/.bin/wrangler deploy
./node_modules/.bin/wrangler secret put SENDERS
nub run login
```

`SENDERS` is a comma-separated list of lowercase email addresses.
`nub run login` uses Pi's ChatGPT device flow and uploads the session to `PI_LOGIN` on confirmation.
Check account permissions for unattended use. Restrict access to Worker secrets and Durable Object
storage, which holds refresh tokens, email content and repository data.

Bind the Worker to the custom domain at `ORIGIN`. Rate-limit `/auth/*`.
Route `INBOX` and its plus-addresses to the Worker. Verify that Email Routing preserves the full
envelope recipient and supplies a single trusted `mx.cloudflare.net` authentication result with
DKIM and DMARC passes. Reject upstream mail that can inject this header.

## Passkeys

Set `LIVE` to `yes`, redeploy, then issue an invitation from a trusted administrator machine.

```sh
nub run invite https://poppy.example.org editor@example.org
./node_modules/.bin/wrangler secret put DEVICES < .devices.json
```

Share the single-use link privately outside email. It expires in 15 minutes.
Keep a backup of `.devices.json`. Each upload replaces the registry.
Repeat for another passkey. Synced passkeys can span devices.

Browser sessions last 14 days. To revoke a passkey and its sessions, remove its registry
entry and upload the registry again. Remove the address from `SENDERS` to revoke both web and email access.

## Email

Protect authorized mailboxes with MFA. An email reply can authorize publication independently of a passkey.
The model interprets approval and checks conditions against the diff. Test conditional replies,
quoted messages and requests to wait before granting production access.
Keep tagged reply addresses private. Test a request, a follow-up and a rejection before enabling more senders.

Send plain text up to 12,000 characters, without attachments. Messages above 500 KB are rejected.
Check `adiunkt-failed` and the PR before retrying a failed delivery.

## Browser budget

Poppy reserves three minutes per browser launch, including failures and retries.
The Iramako Durable Object admits 1,100 launches in any rolling 32 days.
At [$0.09 per browser hour](https://developers.cloudflare.com/browser-run/pricing/),
55 reserved hours cost at most $4.95 at list price before included hours.
The one-minute deadline leaves two minutes for cleanup and idle expiry.
Unused time stays reserved. Exhaustion blocks publication and leaves the PR open.

This application limit covers one Durable Object. Keep its storage across deployments.
Check Cloudflare billing separately for actual session duration, concurrent browsers,
other workloads and plan fees. Cloudflare imposes no maximum lifetime on active sessions.
