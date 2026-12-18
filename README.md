# Adiunkt

Email a question or request a change. Adiunkt replies with an answer or opens a pull request.
It can run the app offline, measure the layout and share screenshots or a short recording.

Poppy also accepts revisions and publication decisions by email or on a passkey-protected page.

## Development

[Node.js](https://nodejs.org/) 26 and [Nub](https://nubjs.com/docs/install) 0.11.4.

```sh
nub install --frozen-lockfile
nub run check
```

`nub run dev` starts the Worker in standby.

Run `nub run test:browser` after the build to check the review in Chrome.
Set `CHROME_PATH` to use a local Chromium executable.

[Deployment and access](docs/deployment.md)
