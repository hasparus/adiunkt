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

Effect UI renders the Polish mobile report on the Worker. Only the login and enrollment screens need JavaScript. The build performs a Wrangler dry run.

## Passkeys

Use a permanent HTTPS origin. Poppy uses SimpleWebAuthn with discoverable credentials and required user verification. The browser asks for Face ID, a PIN or another supported method at sign-in. A Secure HttpOnly session lasts 14 days per browser, including across emailed links. Approving during that session requires an explicit tap. Logging out invalidates that browser session.

On one trusted administrator computer, keep a private backup of the ignored .devices.json registry. To enroll a passkey, run these commands with your actual host and email.

```sh
nub run invite https://poppy.example.org irena@example.net
./node_modules/.bin/wrangler secret put DEVICES < .devices.json
```

Each upload replaces the entire registry. Send the printed single-use link over a trusted channel separate from the mailbox. Open it within 15 minutes. Its secret is in the fragment. The admin registry stores only its hash, address and enrollment deadline. Keep the entry after enrollment. Repeat for another passkey. Synced passkeys can work on multiple devices. To revoke a credential and its sessions, remove its entry and upload the registry again. A new enrollment link provides recovery. Apply rate limits to /auth/*, set retention limits for session and challenge records and test device recovery before production.

## Review and publishing

Poppy suggests a summary, Markdown report and one relative page path. The Worker renders headings, lists and emphasis as escaped Effect UI elements. It never gives model content control of links, images or publication forms.

Create private R2 bucket adiunkt-previews and configure CF_ACCOUNT and a narrowly scoped RENDER_TOKEN secret for the Cloudflare Browser Rendering screenshot endpoint. Set an R2 lifecycle rule for mobile/ captures. The first signed-in review lazily captures 390 × 844 JPEGs from the matching base production and head preview Vercel deployments. It requires public vercel.app URLs reported by vercel[bot]. Missing or protected deployments, redirects, absent pages or content below the fold may make the comparison unavailable or incomplete. Verify the actual preview before publishing.

The requester can publish or reject from the page or reply to the report with just **Zatwierdzam** or **Odrzucam**. English **Approve** and **Reject** also work. A rejection locks the decision in Poppy and leaves the GitHub PR open. Only a reply to the exact random Reply-To alias for the sender and commit is eligible, for seven days. Ordinary emails, quoted decisions and ambiguous replies cannot approve. Replies on this alias bypass the model. Send new requests to the base inbox. If checks are pending, retry after they pass.

Email approval is independent of passkey authentication. Anyone controlling the mailbox could publish. Protect it with strong MFA, keep alias addresses private, and test that the routing service delivers the full tagged envelope recipient. Removing a passkey does not disable email approval. Remove the address from SENDERS to revoke both channels.

## How it works

The email handler filters the envelope recipient, sender, From header, auto responses and Cloudflare Authentication-Results. It requires a single mx.cloudflare.net result with DKIM and DMARC passes and a Message-ID. Test the actual headers supplied by Email Routing with the intended mail provider before enabling. Use only a trusted inbound route that supplies or sanitizes authentication results. These checks do not prove mailbox ownership. Spoofed headers, account compromise and prompt injection are risks.

Cloudflare Queues delivers requests to a SQLite-backed Durable Object. A Pi Durable session per message uses the Agents SDK PiHarness and a read-only tool for website text files. GitHub operations target hasparus/iramako. Poppy can propose multiple text edits, create or delete pages, remove products and edit package manifests. The Worker validates file paths and replacements and opens a PR on a dedicated branch. It passes no GitHub credentials or shell to the model. There is no dependency installation or build runner in this Worker. Use isolated preview builds without secrets or privileged workflows. Website code and dependency changes can execute in CI and production. Review them carefully.

The sender gets an answer or a link to a Polish review page. Publication requires either the requester’s authenticated same-origin form submission or a verified email approval, matching PR head, successful checks and a successful GitHub Preview deployment from vercel[bot] with a vercel.app URL. GitHub receives the reviewed SHA on merge. Protect main with required checks, prohibit direct pushes, disallow bypass and enable squash merges. GitHub's branch rules are authoritative. Enable automatic production deployment from main separately. Merge success does not confirm deployment.

## Subscription login

Use Pi's openai-codex provider. No OpenAI API key fallback. The selected model must be available to the account and present in the pinned Pi catalog. Check the subscription terms for delegated, unattended use before enabling another sender. OAuth support alone does not grant that permission.

After logging into Wrangler and deploying the disabled Worker in your private Cloudflare account, run `nub run login` on your trusted computer. Open the device verification page shown in the terminal and sign in yourself. Enable device code login in ChatGPT security settings if needed. Confirm the target to pipe the OAuth credential directly into the PI_LOGIN Worker secret. Never share codes or tokens. The Worker stores rotating credentials in private Durable Object storage, including refresh tokens. Restrict Worker administration and storage access. Re-run login to rotate the seed. To disconnect, disable live processing, revoke the session at the provider, delete PI_LOGIN and clear stored credentials and transcripts before reusing the object.

## Private staging setup

1. Configure a separate staging Cloudflare account or environment. Create queues adiunkt-jobs and adiunkt-failed. Enable Email Routing and outbound Email Service on a dedicated domain. Configure a verified sender and restrict outbound destinations to approved addresses. Only this Worker should produce jobs.
2. Configure a Worker custom domain. Set ORIGIN to the HTTPS origin without a trailing slash. Set INBOX to a lowercase mailbox with at most 15 characters before @. Route it and its plus-addresses to the same Worker. Set SENDERS as a secret containing comma-separated lowercase email addresses. Never put secrets in wrangler.jsonc.
3. Use a short-lived repository-scoped GitHub credential in GITHUB_TOKEN with contents and pull requests read/write and checks, statuses and deployments read. Grant no workflow or admin permissions. The prototype doesn't renew GitHub tokens. Use a separate test repository by replacing the hard-coded target in github.ts and review.ts for staging.
4. Deploy the Worker with LIVE set to no. Configure secrets with Wrangler, complete the subscription login, configure the inbound route and test with your own sender first. Set LIVE to yes only for a controlled trial. Confirm real header provenance, model availability, preview URLs, passkeys, tagged replies and branch protection before broadening access.
5. Check the failure queue and logs. Review delivery retries manually. In-flight operation IDs and finished replies are deduplicated, but a crash between external writes and state updates can leave an orphan branch or duplicate an email. Set usage limits and retention policies before production. Pi session transcripts include message content and repository data.

Each new base-inbox message starts an independent task. Plain text up to 12,000 characters is supported. Attachments and HTML-only messages trigger a request for plain text. Messages over 500 KB are rejected. There is no deployment monitoring, conversation threading or automatic rollback.
