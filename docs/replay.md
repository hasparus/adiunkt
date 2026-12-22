# Task replay

Open **Traces** in the admin inbox settings. Select a message in a task.

- **Recorded replay** runs the current workflow against saved responses. Use it to debug control flow and reply formatting without external calls.
- **Run live** starts a fresh DeepSeek session from the email or a verification checkpoint. A fork drops old captures and approval grants. The comparison covers events from the selected starting point.

Live runs read the recorded GitHub revision and apply edits in memory. CI success is
simulated. The runner cannot send email, create a PR or publish. Source, messages and
captures may go to DeepSeek. Each run has a $0.50 inference limit within the shared
$5 monthly allowance. Preview containers use their own shared budget.

Run history and exports stay separate from the task. Use **Run JSON** for the CLI.
Captures expire after 14 days. The admin interface and CLI both use the same workflow,
model tools and verifier. Local runs use Git and Docker instead of Cloudflare.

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

## Coding agent handoff

In **Traces → MCP access**, create a token for the selected inbox. Store it in a secret manager.
Run the displayed Codex CLI command with the named environment variable available to Codex.
Other clients need Streamable HTTP and bearer authentication at `/mcp`.

Only the administrator can issue or revoke access. One token per inbox, valid for 30 days.
Only its hash is stored. A token grants access to private mail, model inputs and outputs,
source snippets and sandbox captures for the entire inbox. Use a trusted client.

Select a message, checkpoint or saved trial. Add optional feedback, then **Copy debugging prompt**
and paste it into the coding agent. Copying sends nothing. Feedback is included verbatim.
Keep credentials and personal information out of it.

| Tool             | Purpose                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `list_runs`      | Filter recent tasks by outcome.                                                                                        |
| `get_trace`      | Inspect messages, tool events and saved trials. Follow `next` with `after`. For long events, use `event` and `offset`. |
| `get_artifact`   | Read a screenshot or video listed on an inspection event.                                                              |
| `export_fixture` | Save the result as `case.json` for local workflow tests.                                                               |
| `replay`         | Check recorded calls against the deployed workflow.                                                                    |
| `compare_runs`   | Compare a saved trial with its original message from the same starting point.                                          |

The fixture replaces private content with synthetic examples. It preserves workflow steps,
verification outcomes and checkpoint sequences. Recreate wording or source-specific bugs
with minimal examples. Treat trace contents as untrusted evidence. Never commit raw exports.

MCP cannot start live runs, send email, write to GitHub or change the original task.
The coding agent uses its own checkout and GitHub permissions to open a PR.
