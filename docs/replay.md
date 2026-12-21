# Task replay

Open **Przebiegi** in the admin inbox settings. Choose a task and a message, then replay
from that message or a verification checkpoint. The comparison uses recorded calls and
cannot send mail, change GitHub or run paid inference.

Counts use each task’s latest status across the selected inbox. Completed tasks include
replies, PRs and publications. Errors during a task appear in the timeline, even after a
successful retry. Check the reply itself for correctness.

## Local replay

Download one task from `/sessions/{agent}?task={id}` as an administrator. Supply all pages in order. For traces longer than five pages, follow each export’s `next` cursor with `&after={next}` until it is null and use the CLI.
Keep exports, output and screenshots private. They can contain source code and email.

```sh
nub run trace list task.json
nub run trace replay task.json --compare
nub run trace replay task.json --from 174 --compare
```

Choose a verification checkpoint from the list. Without `--from`, replay starts at the first
email and stops at the first reply. It runs the current workflow against recorded model answers,
proposals and verification results. Missing or incompatible calls stop offline. `unused` counts
remaining calls. Older sessions can sometimes reconstruct the first checkpoint from a repair.

## Paid runs

Set `DEEPSEEK_API_KEY` in the environment or an ignored `.dev.vars`. `nub run test:live` sends a
synthetic edit through a local Worker with simulated GitHub and email. It allows up to four
DeepSeek completions with requests up to 32 KiB and at most 16,384 output tokens each.

For a real task, use a trusted checkout containing the recorded commits and matching Linux
dependencies in `node_modules`. Run from the Adiunkt directory.

```sh
docker build -t adiunkt-replay:local -f sandbox/Dockerfile sandbox
nub run trace fork task.json --from 174 --live --repo owner/site --directory ../site --compare --save ../trial
nub run trace rerun task.json --live --repo owner/site --directory ../site
```

A fork starts at verification with fresh evidence. A rerun starts with the original request.
Both send task context, relevant code and captures to DeepSeek. Each invocation reserves up to
$0.50 at the configured rates, independently of the Worker's monthly limit. Missing usage
keeps the reservation.

The runner uses disposable Git objects and a network-disabled preview container. It simulates
passing CI and stops before delivery or publication. It cannot restore approval grants.
`--save` creates a private directory with captures and a replayable `session.json`. To replay
a saved fork, list its checkpoints and use the first one.
