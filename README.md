# Adiunkt

Email a question or request a change. Adiunkt replies with an answer or opens a pull request.
Attach or paste up to four PNG, JPEG, GIF or WebP images (4 MiB total, 25 megapixels each).
It can run the app offline, measure the layout and share screenshots or a short recording.
Then it accepts revisions and publication decisions by email or on a passkey-protected page.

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

[Deployment and access](docs/deployment.md)

[Task replay](docs/replay.md)
