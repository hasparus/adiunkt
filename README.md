# Adiunkt

A very simple email-based agent. Email it a question and it replies with an answer.
Email it a change and it opens a pull request.

It can run your app offline, measure the layout and reply with screenshots or a short recording.

Each inbox is an address tied to one GitHub repository, with its own allowed senders and instructions.
An inbox either stops at the pull request, or merges it after you approve by email or on a
passkey-protected page.

## Self-hosting

Adiunkt runs on your Cloudflare account. You need:

- a domain on Cloudflare with Email Routing and outbound Email Service
- Workers, Queues, R2 and Browser Run, plus Containers to run apps offline
- your own GitHub App, installed only on the repositories it should change
- a DeepSeek, OpenAI or Anthropic API key

Follow [Deployment and access](docs/deployment.md), starting with a test repository and mailbox.
Skip its Migration section, which only applies to the original deployment.

In a fork, change these first:

- the name and URL in the GitHub App registration link, and the `github.com/apps/adiunkt` link in `src/settings.ts`
- the repository, `CLOUDFLARE_ACCOUNT_ID` and `adiunkt.palestra.sh` URLs in `.github/workflows/ci.yml`, to deploy from CI.
  It updates an existing deployment that uses DeepSeek, so deploy by hand first.
- the language. The agent writes emails in Polish, set in `src/prompts.ts`, and most pages are in Polish too.

## Development

[Node.js](https://nodejs.org/) 26 and [Nub](https://nubjs.com/docs/install) 0.11.4.

```sh
nub install --frozen-lockfile
nub run check
```

`nub run dev` starts the Worker in standby.

`nub run verify` runs the [TLA-TS](https://github.com/aidenybai/tla-ts) models in `test/*.tla.ts`.
They exercise the Worker’s decision and budget rules under reordered replies, queue retries,
overlapping calls and rolling quota windows. Bounds are local to each model.

Run `nub run test:browser` after the build to check the review in Chrome.
Set `CHROME_PATH` to use a local Chromium executable.

[Replay recorded tasks](docs/replay.md) to debug a run.
