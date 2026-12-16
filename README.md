# Adiunkt

A very simple email-based agent.

Poppy helps Irena maintain hasparus/iramako by email. This is a staging prototype. Live mode is disabled.

## Run locally

Install Node 24 and [Nub](https://nubjs.com/docs/install) 0.11.4. Run these commands from the repository root.

```sh
nub install --frozen-lockfile
nub run check
nub run test
nub run build
nub run dev
```

The Worker renders a single Effect UI confirmation page as HTML with no client scripts. It denies review requests until Access and live mode are configured. Opening the emailed link never publishes changes. A form POST approves only the displayed commit. The build performs a Wrangler dry run.

## How it works

The email handler filters the envelope recipient, sender, From header, auto responses and Cloudflare Authentication-Results. It requires a single mx.cloudflare.net result with DKIM and DMARC passes and a Message-ID. Test the actual headers supplied by Email Routing with the intended mail provider before enabling. Use only a trusted inbound route that supplies or sanitizes authentication results. These checks do not prove mailbox ownership. Spoofed headers, account compromise and prompt injection are risks.

Cloudflare Queues delivers requests to a SQLite-backed Durable Object. A Pi Durable session per message uses the Agents SDK PiHarness and a read-only tool for website text files. GitHub operations target hasparus/iramako. Poppy can propose multiple text edits, create or delete pages, remove products and edit package manifests. The Worker validates file paths and replacements and opens a PR on a dedicated branch. It passes no GitHub credentials or shell to the model. There is no dependency installation or build runner in this Worker. Use isolated preview builds without secrets or privileged workflows. Website code and dependency changes can execute in CI and production. Review them carefully.

The sender gets an answer or a link to a Polish review page. Publication requires a signed Cloudflare Access JWT for that sender, same-origin POST, matching PR head, successful checks and a successful GitHub Preview deployment from vercel[bot] with a vercel.app URL. GitHub receives the reviewed SHA on merge. Protect main with required checks, prohibit direct pushes, disallow bypass and enable squash merges. GitHub's branch rules are authoritative. Enable automatic production deployment from main separately. Merge success does not confirm deployment.

## Subscription login

Use Pi's openai-codex provider. No OpenAI API key fallback. The selected model must be available to the account and present in the pinned Pi catalog. Check the subscription terms for delegated, unattended use before enabling another sender. OAuth support alone does not grant that permission.

After logging into Wrangler and deploying the disabled Worker in your private Cloudflare account, run `nub run login` on your trusted computer. Open the device verification page shown in the terminal and sign in yourself. Enable device code login in ChatGPT security settings if needed. Confirm the target to pipe the OAuth credential directly into the PI_LOGIN Worker secret. Never share codes or tokens. The Worker stores rotating credentials in private Durable Object storage, including refresh tokens. Restrict Worker administration and storage access. Re-run login to rotate the seed. To disconnect, disable live processing, revoke the session at the provider, delete PI_LOGIN and clear stored credentials and transcripts before reusing the object.

## Private staging setup

1. Configure a separate staging Cloudflare account or environment. Create queues adiunkt-jobs and adiunkt-failed. Enable Email Routing and outbound Email Service on a dedicated domain. Configure a verified sender and restrict outbound destinations to approved addresses. Only this Worker should produce jobs.
2. Configure a Worker custom domain and protect it with Cloudflare Access. Restrict the Access app to the authorized mailboxes. Set ORIGIN to the HTTPS origin without a trailing slash, ACCESS_ISSUER to the exact Access team issuer URL and ACCESS_AUD to the app audience. Set INBOX to the lowercase Poppy address. Set SENDERS as a secret containing comma-separated lowercase email addresses. Never put secrets in wrangler.jsonc.
3. Use a short-lived repository-scoped GitHub credential in GITHUB_TOKEN with contents and pull requests read/write and checks, statuses and deployments read. Grant no workflow or admin permissions. The prototype doesn't renew GitHub tokens. Use a separate test repository by replacing the hard-coded target in github.ts and review.ts for staging.
4. Deploy the Worker with LIVE set to no. Configure secrets with Wrangler, complete the subscription login, configure the inbound route and test with your own sender first. Set LIVE to yes only for a controlled trial. Confirm real header provenance, model availability, preview URLs, Access and branch protection before broadening access.
5. Check the failure queue and logs. Review delivery retries manually. In-flight operation IDs and finished replies are deduplicated, but a crash between external writes and state updates can leave an orphan branch or duplicate an email. Set usage limits and retention policies before production. Pi session transcripts include message content and repository data.

Each message starts an independent task. Plain text up to 12,000 characters is supported. Attachments and HTML-only messages trigger a request for plain text. Messages over 500 KB are rejected. There is no deployment monitoring, conversation threading or automatic rollback.
