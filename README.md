# Adiunkt

Website maintenance by email.

Poppy turns requests for [Iramako](https://github.com/hasparus/iramako) into pull requests.
She checks the preview in a mobile browser and sends a report with before and after screenshots.
Reply in Polish or English to ask for changes, approve publication or decline.
The review page also accepts passkeys.

## Development

[Node.js](https://nodejs.org/) 24 and [Nub](https://nubjs.com/docs/install) 0.11.4.

```sh
nub install --frozen-lockfile
nub run check
```

`nub run dev` starts the Worker. Live requests are disabled by default.

[Deployment and access](docs/deployment.md)

Run `nub run test:browser` after the build to check the review in Chrome.
Set `CHROME_PATH` to use a local Chromium executable.
