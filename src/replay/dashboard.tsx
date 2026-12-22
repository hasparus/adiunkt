import { renderToStaticMarkup } from "react-dom/server.edge";
import { z } from "zod";

import type { Card, Stage } from "../board.ts";
import type { Trace } from "./trace.ts";
import type { Trial, Trials } from "./trials.ts";

import { random } from "../auth.ts";
import { Handoff, clipboard } from "./handoff.tsx";
import {
  baseline,
  selectRun,
  compare,
  duration,
  metrics,
  problem,
  groups,
  filters,
  forkStart,
  inspectMessage,
  readMessage,
  overview,
  selection,
  type History,
  type Message,
  type Row,
} from "./inspect.ts";
import { dashboardCss } from "./style.ts";

const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const limit = 25;
const field = (value: Row["event"][string]) => z.string().safeParse(value).data;
const invalid = () => new Response(null, { status: 400 });
const labels: Record<Stage, string> = {
  waiting: "Awaiting reply",
  queued: "Queued",
  working: "Running",
  testing: "Verifying",
  publishing: "Publishing",
  ready: "Awaiting review",
  blocked: "Blocked",
  failed: "Failed",
  approve: "Published",
  reject: "Rejected",
  done: "Replied",
  pr: "PR opened",
};
const names = new Map(
  Object.entries({
    received: "Message",
    sent: "Reply sent",
    turn: "Model",
    checkpoint: "Checkpoint",
    verification: "Verification",
    read: "Read file",
    inspect: "Preview",
    inspect_failed: "Preview failed",
    error: "Error",
    receipt: "Receipt",
    ...labels,
    finished: "Finished",
  }),
);
function simulated(stage: string) {
  if (stage === "pr") return "PR draft";
  if (stage === "done") return "Reply drafted";
  return names.get(stage) ?? stage;
}
function unpack(value: string | undefined) {
  if (value === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed;
  } catch {
    return value;
  }
}
function EventRow({ row, draft }: { row: Row; draft: boolean }) {
  const { event, seq, at } = row;
  const name = draft && event.kind === "sent" ? "Draft reply" : (field(event.stage) ?? event.kind);
  const ms = z.number().safeParse(event.ms).data;
  const input = z.object({ mode: z.string() }).safeParse(unpack(field(event.input))).data;
  const verdict = z.object({ status: z.string() }).safeParse(event.result).data;
  const detail =
    event.kind === "turn"
      ? [input?.mode, field(event.model), ms === undefined ? null : duration(ms)]
          .filter(Boolean)
          .join(" · ")
      : (field(event.path ?? event.category) ??
        verdict?.status ??
        (event.kind === "checkpoint" ? "#" + seq : ""));
  const data = Object.fromEntries(
    Object.entries(event).map(([key, value]) => [
      key,
      ["input", "answer", "metrics", "request"].includes(key)
        ? (unpack(field(value)) ?? value)
        : value,
    ]),
  );
  return (
    <details
      id={(draft ? "live-" : "event-") + seq}
      data-event={event.kind}
      data-error={problem(row)}
    >
      <summary>
        <time>{at ? clock.format(at) : "#" + seq}</time>
        <b>{draft ? simulated(name) : (names.get(name) ?? name)}</b>
        <span>{detail}</span>
      </summary>
      <pre>{JSON.stringify({ seq, ...data }, null, 2)}</pre>
    </details>
  );
}
function Timeline({
  message,
  href,
  page,
  draft = false,
}: {
  message: ReturnType<typeof readMessage>;
  href: string;
  page: number;
  draft?: boolean;
}) {
  const { events, cursors, visible } = message;
  const errors = events.filter(problem);
  const first = errors[0];
  const id = draft ? "live" : "events";
  const link = (target: number) => href + "&" + id + "=" + target;
  const errorPage = first ? cursors.findLastIndex((cursor) => cursor < first.seq) + 1 : 0;
  return (
    <section data-slot="timeline" id={id}>
      <h2>
        {draft ? "Live events" : "Events"} <small>{events.length}</small>
        {first && (
          <a
            data-error="true"
            href={
              (page === errorPage ? "" : link(errorPage)) +
              "#" +
              (draft ? "live-" : "event-") +
              first.seq
            }
          >
            Jump to {errors.length === 1 ? "error" : "first of " + errors.length + " errors"} ↓
          </a>
        )}
        {cursors.length > 1 && (
          <span
            data-slot="pages"
            role="group"
            aria-label={draft ? "Live event pages" : "Event pages"}
          >
            {page > 1 && <a href={link(page - 1) + "#" + id}>Previous</a>}
            <span>
              {page} / {cursors.length}
            </span>
            {page < cursors.length && <a href={link(page + 1) + "#" + id}>Next</a>}
          </span>
        )}
      </h2>
      {visible.map((row) => (
        <EventRow key={row.seq} row={row} draft={draft} />
      ))}
    </section>
  );
}
function Result({ result }: { result: Awaited<ReturnType<typeof compare>> }) {
  if (!result)
    return (
      <p role="alert" id="result">
        Replay stopped. The trace is incomplete or the call order changed.
      </p>
    );
  return (
    <section id="result">
      <h2>{result.matches ? "Reply matches original" : "Replayed reply"}</h2>
      <p>
        {names.get(result.stage) ?? result.stage} ·{" "}
        {result.from === "email" ? "from email" : "from #" + result.from}
      </p>
      {!result.matches && <div data-slot="letter">{result.email}</div>}
      {result.errors.length > 0 && <p data-error="true">Errors · {result.errors.join(", ")}</p>}
      {Boolean(result.unused) && <p>Unused calls · {result.unused}</p>}
    </section>
  );
}
function active(trial: Trial) {
  return trial.status === "queued" || trial.status === "running";
}
function price(usage: Trial["usage"]) {
  return usage.missing ? "partial cost" : "$" + (usage.nano / 1e9).toFixed(4);
}
function LiveReplay({ trace, trials, seq }: { trace: Trace; trials: Trials; seq: number }) {
  if (!trials.enabled) return <p>Live runs require DeepSeek billing.</p>;
  if (!trace.initial?.base && trace.points.length === 0) return <p>No source revision recorded.</p>;
  return (
    <section data-slot="live">
      <h2>
        Live run <small>DeepSeek Flash</small>
      </h2>
      <form method="post">
        <input type="hidden" name="task" value={trace.task} />
        <input type="hidden" name="message" value={seq} />
        <input type="hidden" name="nonce" value={crypto.randomUUID()} />
        <select aria-label="Start live run from" name="from">
          {trace.initial?.base && (
            <option value="email">Email · {trace.initial.base.slice(0, 8)}</option>
          )}
          {trace.points.map((p) => (
            <option key={p.seq} value={p.seq}>
              Checkpoint #{p.seq} · {p.review.head.slice(0, 8)}
              {p.reconstructed ? " (reconstructed)" : ""}
            </option>
          ))}
        </select>
        <button type="submit">Run live</button>
      </form>
      <p>
        Up to $0.50 for inference.{" "}
        {trials.local ? "Sandbox usage billed separately." : "Sandbox disabled."} Simulated CI. No
        email or GitHub writes.
      </p>
    </section>
  );
}
function Downloads({
  cursors,
  href,
  label,
  filename,
}: {
  cursors: number[];
  href: string;
  label: string;
  filename: string;
}) {
  return cursors.map((after, i) => (
    <a
      key={after}
      href={href + (after ? "&after=" + after : "")}
      download={filename + "-" + (i + 1) + ".json"}
    >
      {label}
      {cursors.length > 1 ? " " + (i + 1) : ""}
    </a>
  ));
}
function TrialResult({
  trial,
  original,
  origin,
  refresh,
  trace,
  href,
  sample,
  downloads,
}: {
  trial: Trial;
  original: Message;
  origin: string;
  refresh: boolean;
  trace: Trace;
  href: string;
  sample: Message | null;
  downloads: number[];
}) {
  const events = sample?.events ?? [];
  const output = field(events.find((e) => e.event.kind === "sent")?.event.text);
  const label = trial.stage ?? trial.status;
  const changed = output?.replace("https://review.invalid/?", origin + "/?") !== trace.original;
  const old = baseline(original, trial.from);
  const next = metrics(events);
  const outcome = trace.finalStage?.stage;
  return (
    <section id="trial">
      <h2>
        Live result <small>{trial.from === "email" ? "Email" : "Checkpoint #" + trial.from}</small>
      </h2>
      <table aria-label="Run comparison">
        <thead>
          <tr>
            <th>Metric</th>
            <th>Original</th>
            <th>Live</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>Outcome</th>
            <td>{outcome ? (names.get(outcome) ?? outcome) : "—"}</td>
            <td>{simulated(label)}</td>
          </tr>
          <tr>
            <th>Model calls</th>
            <td>{old.calls}</td>
            <td>{trial.usage.calls}</td>
          </tr>
          <tr>
            <th>Model time</th>
            <td>{old.time}</td>
            <td>{next.time}</td>
          </tr>
          <tr>
            <th>Model cost</th>
            <td>{old.cost}</td>
            <td>{price(trial.usage)}</td>
          </tr>
          <tr>
            <th>Previews</th>
            <td>{old.previews}</td>
            <td>{next.previews}</td>
          </tr>
          <tr>
            <th>Errors</th>
            <td>{old.errors}</td>
            <td>{next.errors}</td>
          </tr>
        </tbody>
      </table>
      <p>Live elapsed · {duration(trial.elapsed)} · CI simulated</p>
      {active(trial) && (
        <p>
          {refresh
            ? "Updating every 4 seconds…"
            : "Run may have stopped. Refresh to check its status."}
        </p>
      )}
      {trial.problem && (
        <p role="alert" data-error="true">
          {trial.problem}
        </p>
      )}
      {output !== undefined && (
        <>
          <h2>
            {trace.original
              ? changed
                ? "Reply changed"
                : "Reply matches original"
              : "Draft reply"}
          </h2>
          {changed && <div data-slot="letter">{output}</div>}
        </>
      )}
      <div data-slot="exports">
        <Downloads
          cursors={downloads}
          href={href + "&file=json"}
          label="Run JSON"
          filename={"trial-" + trial.id.slice(0, 8)}
        />
        {trial.files.map((file) => (
          <a key={file} href={href + "&file=" + file} download={file}>
            {file}
          </a>
        ))}
      </div>
    </section>
  );
}

function Replay({
  trace,
  href,
  from,
  result,
}: {
  trace: Trace | null;
  href: string;
  from: string | number | undefined;
  result: Awaited<ReturnType<typeof compare>>;
}) {
  if (!trace || (!trace.initial && trace.points.length === 0))
    return <p>No replayable calls recorded.</p>;
  return (
    <section data-slot="replay">
      <h2>Recorded replay</h2>
      <p>Check workflow logic with saved responses. No external calls.</p>
      <nav data-slot="actions" aria-label="Replay from">
        {trace.initial && <a href={href + "&from=email#result"}>From email</a>}
        {trace.points.map((point) => (
          <a key={point.seq} href={href + "&from=" + point.seq + "#result"}>
            From checkpoint #{point.seq}
            {point.reconstructed ? " (reconstructed)" : ""}
          </a>
        ))}
      </nav>
      {from !== undefined && <Result result={result} />}
    </section>
  );
}
function Conversation({ message }: { message: Message }) {
  return message.events.map(({ seq, event }) => {
    if (event.kind !== "received" && event.kind !== "sent") return null;
    return (
      <section data-direction={event.kind} key={seq}>
        <h2>{event.kind === "received" ? "Message" : "Sent reply"}</h2>
        <div data-slot="letter">{field(event.text) ?? "No text"}</div>
      </section>
    );
  });
}
function Stats({
  cards,
  counts,
  filter,
}: {
  cards: Card[];
  counts: ReturnType<typeof overview>["counts"];
  filter: string | undefined;
}) {
  return (
    <nav aria-label="Task outcomes">
      <a href="?" aria-current={!filter}>
        All <b>{cards.length}</b>
      </a>
      {filters.options.map((key) => (
        <a key={key} href={"?filter=" + key} aria-current={filter === key} data-kind={key}>
          {groups[key]} <b>{counts[key]}</b>
        </a>
      ))}
    </nav>
  );
}

export async function debuggerPage(
  url: URL,
  agent: string,
  agents: string[],
  cards: Card[],
  history: History,
  trials?: Trials,
) {
  const parsed = selection.safeParse(Object.fromEntries(url.searchParams));

  if (!parsed.success) return invalid();
  const { task, filter, offset, message, from, trial, events, live } = parsed.data;
  const { counts, visible } = overview(cards, filter ?? null);
  const list = visible.slice(offset, offset + limit);
  const selected = task ? cards.find((card) => card.id === task) : list[0];
  if ((task && !selected) || (!task && (message || from))) return invalid();
  const link = (start: number) => "?offset=" + start + (filter ? "&filter=" + filter : "");
  const taskLink = (card: Card) => link(offset) + "&task=" + card.id;
  const recording = selected ? history.message(selected.id, message) : null;
  const starts = recording?.starts ?? [];
  const current = recording && readMessage(agent, recording, events);
  const { seq, runs, chosen } = selectRun(
    recording,
    selected && trials ? trials.list(selected.id) : [],
    trial,
  );
  if (message && !current) return invalid();
  const trace = current ? inspectMessage(current) : null;
  const checkpoint = from === "email" ? undefined : from;
  if (
    from &&
    (!trace || (checkpoint ? !trace.points.some((p) => p.seq === checkpoint) : !trace.initial))
  )
    return invalid();
  const result = from && trace ? await compare(trace, checkpoint, url.origin) : null;
  if (trial && (!chosen || !task || !message)) return invalid();
  const saved = chosen && trials ? trials.history.message(chosen.id) : null;
  const sample = saved && readMessage(agent, saved, live);
  if (events > (current?.cursors.length ?? 1) || live > (sample?.cursors.length ?? 1))
    return invalid();
  const href = selected ? taskLink(selected) + "&message=" + seq : "";
  const timeline = href + (chosen ? "&trial=" + chosen.id : "") + (from ? "&from=" + from : "");
  const refresh = chosen && active(chosen) && Date.now() - chosen.created < 900_000;
  const nonce = random();
  const html = renderToStaticMarkup(
    <main>
      <header>
        <strong>adiunkt</strong>
        <span>/</span>
        <h1>traces</h1>
        {agents.length > 1 ? (
          <details>
            <summary>{agent}</summary>
            <div>
              {agents.map((a) => (
                <a key={a} href={"/traces/" + a} aria-current={agent === a}>
                  {a}
                </a>
              ))}
            </div>
          </details>
        ) : (
          <strong>{agent}</strong>
        )}
        <a href="?mcp=access">MCP access</a>
        <a href={"/admin?edit=" + agent}>Inboxes</a>
      </header>
      <Stats cards={cards} counts={counts} filter={filter} />
      <div data-slot="layout">
        <aside>
          <h2>
            Tasks <small>{visible.length}</small>
          </h2>
          {list.map((card) => (
            <a
              data-stage={card.stage}
              href={taskLink(card) + "#task"}
              key={card.id}
              aria-current={card === selected}
            >
              <b>{card.subject || "No subject"}</b>
              <small>
                {date.format(card.created)} · {labels[card.stage]}
              </small>
            </a>
          ))}
          {offset > 0 && <a href={link(Math.max(0, offset - limit))}>Newer</a>}
          {offset + limit < visible.length && <a href={link(offset + limit)}>Older</a>}
          {list.length === 0 && <p>No matching tasks</p>}
        </aside>
        {selected && (
          <article id="task">
            <div data-slot="title">
              <h2>{selected.subject || "No subject"}</h2>
              <div data-slot="exports">
                <Downloads
                  cursors={history.downloads(selected.id)}
                  href={"/sessions/" + agent + "?task=" + selected.id}
                  label="Download JSON"
                  filename={agent + "-" + selected.id.slice(0, 8)}
                />
              </div>
            </div>
            <p>
              {labels[selected.stage]}
              {selected.pr && " · PR #" + selected.pr} · {duration(selected.elapsed)} ·{" "}
              {selected.usage.calls} model {selected.usage.calls === 1 ? "call" : "calls"} ·{" "}
              {selected.usage.missing
                ? "partial cost"
                : "≈ $" + (selected.usage.nano / 1e9).toFixed(4)}
            </p>
            {starts.length > 1 && (
              <nav aria-label="Thread">
                {starts.map((start, index) => (
                  <a
                    key={start}
                    aria-current={seq === start}
                    href={taskLink(selected) + "&message=" + start + "#task"}
                  >
                    Message {index + 1}
                  </a>
                ))}
              </nav>
            )}
            {current ? (
              <div data-slot="split">
                <div data-slot="events">
                  {sample && (
                    <Timeline
                      message={sample}
                      page={live}
                      href={timeline + "&events=" + events}
                      draft
                    />
                  )}
                  <Timeline
                    message={current}
                    page={events}
                    href={timeline + (sample ? "&live=" + live : "")}
                  />
                </div>
                <div data-slot="reader">
                  <Conversation message={current} />
                  {seq && (!chosen || (sample && !active(chosen))) && (
                    <Handoff
                      agent={agent}
                      task={selected.id}
                      message={seq}
                      trial={trial}
                      checkpoint={chosen ? forkStart(sample ?? undefined, chosen.from) : checkpoint}
                    />
                  )}
                  {runs.length > 0 && (
                    <section data-slot="runs">
                      <h2>
                        Live runs <small>{runs.length}</small>
                      </h2>
                      <nav aria-label="Live runs">
                        {runs.map((r) => (
                          <a
                            href={href + "&trial=" + r.id + "#trial"}
                            key={r.id}
                            aria-current={r === chosen}
                          >
                            {date.format(r.created)} · {r.from === "email" ? "Email" : "#" + r.from}{" "}
                            · {simulated(r.stage ?? r.status)}
                          </a>
                        ))}
                      </nav>
                    </section>
                  )}
                  {chosen && trace && (
                    <TrialResult
                      origin={url.origin}
                      original={current}
                      refresh={Boolean(refresh)}
                      trial={chosen}
                      trace={trace}
                      href={href + "&trial=" + chosen.id}
                      sample={sample}
                      downloads={trials?.history.downloads(chosen.id) ?? [0]}
                    />
                  )}
                  {trials && trace && seq && <LiveReplay trace={trace} trials={trials} seq={seq} />}
                  <Replay trace={trace} from={from} href={href} result={result} />
                </div>
              </div>
            ) : (
              <p>Trace unavailable. Download the session to inspect it locally.</p>
            )}
          </article>
        )}
      </div>
    </main>,
  );
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Traces · adiunkt</title><style>' +
      dashboardCss +
      "</style>" +
      (refresh ? '<meta http-equiv="refresh" content="4">' : "") +
      "<body>" +
      html +
      '<script nonce="' +
      nonce +
      '">' +
      clipboard +
      "</script></body></html>",
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      },
    },
  );
}
