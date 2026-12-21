import { renderToStaticMarkup } from "react-dom/server.edge";
import { z } from "zod";

import type { Card } from "../board.ts";
import type { Trace } from "./trace.ts";

import { labels } from "../board-page.tsx";
import {
  compare,
  groups,
  filters,
  inspectMessage,
  messages,
  overview,
  selection,
  type History,
  type Message,
  type Row,
} from "./inspect.ts";
import { dashboardCss } from "./style.ts";

const date = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const clock = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const limit = 25;
const field = (value: Row["event"][string]) => z.string().safeParse(value).data;
const invalid = () => new Response(null, { status: 400 });
const names = new Map(
  Object.entries({
    received: "Wiadomość",
    sent: "Wysłano odpowiedź",
    turn: "Model",
    checkpoint: "Punkt kontrolny",
    verification: "Weryfikacja",
    read: "Odczyt pliku",
    inspect: "Podgląd",
    inspect_failed: "Błąd podglądu",
    error: "Błąd",
    receipt: "Potwierdzenie odbioru",
    ...labels,
  }),
);
function duration(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";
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
function problem({ event }: Row) {
  return (
    event.kind === "error" ||
    event.kind === "inspect_failed" ||
    event.result === "failed" ||
    event.sent === false
  );
}
function EventRow({ row }: { row: Row }) {
  const { event, seq, at } = row;
  const name = field(event.stage) ?? event.kind;
  const detail =
    field(event.path ?? event.category ?? event.model) ??
    (event.kind === "checkpoint" ? "#" + seq : "");
  const data = Object.fromEntries(
    Object.entries(event).map(([key, value]) => [
      key,
      ["input", "answer", "metrics", "request"].includes(key)
        ? (unpack(field(value)) ?? value)
        : value,
    ]),
  );
  return (
    <details data-event={event.kind} data-error={problem(row)}>
      <summary>
        <time>{at ? clock.format(at) : "#" + seq}</time>
        <b>{names.get(name) ?? name}</b>
        <span>{detail}</span>
      </summary>
      <pre>{JSON.stringify({ seq, ...data }, null, 2)}</pre>
    </details>
  );
}
function Timeline({ message }: { message: Message }) {
  const errors = message.events.filter(problem);
  return (
    <section data-slot="timeline">
      <h2>
        Zdarzenia <small>{message.events.length}</small>
      </h2>
      {errors.length > 0 && <p data-error="true">Zdarzenia z błędem · {errors.length}</p>}
      {message.events.map((row) => (
        <EventRow key={row.seq} row={row} />
      ))}
    </section>
  );
}
function Result({ result }: { result: Awaited<ReturnType<typeof compare>> }) {
  if (!result)
    return (
      <p role="alert" id="result">
        Nie można odtworzyć przebiegu. Brakuje danych lub kolejność wywołań się zmieniła.
      </p>
    );
  return (
    <section id="result">
      <h2>{result.matches ? "Identyczna odpowiedź" : "Odtworzona odpowiedź"}</h2>
      <p>
        {names.get(result.stage) ?? result.stage} ·{" "}
        {result.from === "email" ? "od wiadomości" : "od #" + result.from}
      </p>
      {!result.matches && <div data-slot="letter">{result.email}</div>}
      {result.errors.length > 0 && <p data-error="true">Błędy · {result.errors.join(", ")}</p>}
      {Boolean(result.unused) && <p>Pominięte wywołania · {result.unused}</p>}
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
    return <p>Brak danych do odtworzenia.</p>;
  return (
    <section data-slot="replay">
      <h2>Odtwórz w izolacji</h2>
      <p>Zapisane odpowiedzi modelu. Bez wysyłki, zmian w repozytorium i opłat.</p>
      <nav data-slot="actions" aria-label="Punkt początkowy">
        {trace.initial && <a href={href + "&from=email#result"}>Od wiadomości</a>}
        {trace.points.map((point) => (
          <a key={point.seq} href={href + "&from=" + point.seq + "#result"}>
            Od weryfikacji #{point.seq}
            {point.reconstructed ? " (rekonstrukcja)" : ""}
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
        <h2>{event.kind === "received" ? "Wiadomość" : "Wysłana odpowiedź"}</h2>
        <div data-slot="letter">{field(event.text) ?? "Brak tekstu"}</div>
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
    <nav aria-label="Wyniki zadań">
      <a href="?" aria-current={!filter}>
        Wszystkie <b>{cards.length}</b>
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
) {
  const parsed = selection.safeParse(Object.fromEntries(url.searchParams));

  if (!parsed.success) return invalid();
  const { task, filter, offset, message, from } = parsed.data;
  const { counts, visible } = overview(cards, filter ?? null);
  const list = visible.slice(offset, offset + limit);
  const selected = task ? cards.find((card) => card.id === task) : list[0];
  if ((task && !selected) || (!task && (message || from))) return invalid();
  const link = (start: number) => "?offset=" + start + (filter ? "&filter=" + filter : "");
  const taskLink = (card: Card) => link(offset) + "&task=" + card.id;
  const session = selected
    ? await messages(history, agent, url, selected.id).catch(() => null)
    : null;
  const parts = session?.parts ?? [];
  const current = message ? parts.find((part) => part.events[0]?.seq === message) : parts.at(-1);
  if (message && !current) return invalid();
  const trace = current ? inspectMessage(current) : null;
  const checkpoint = from === "email" ? undefined : from;
  if (
    from &&
    (!trace || (checkpoint ? !trace.points.some((p) => p.seq === checkpoint) : !trace.initial))
  )
    return invalid();
  const result = from && trace ? await compare(trace, checkpoint, url.origin) : null;
  const html = renderToStaticMarkup(
    <main>
      <header>
        <strong>adiunkt</strong>
        <span>/</span>
        <h1>przebiegi</h1>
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
        <a href={"/admin?edit=" + agent}>skrzynki</a>
      </header>
      <Stats cards={cards} counts={counts} filter={filter} />
      <div data-slot="layout">
        <aside>
          {list.map((card) => (
            <a
              data-stage={card.stage}
              href={taskLink(card) + "#task"}
              key={card.id}
              aria-current={card === selected}
            >
              <b>{card.subject || "Bez tematu"}</b>
              <small>
                {date.format(card.created)} · {labels[card.stage]}
              </small>
            </a>
          ))}
          {offset > 0 && <a href={link(Math.max(0, offset - limit))}>Nowsze</a>}
          {offset + limit < visible.length && <a href={link(offset + limit)}>Starsze</a>}
          {list.length === 0 && <p>Brak zadań</p>}
        </aside>
        {selected && (
          <article id="task">
            <div data-slot="title">
              <h2>{selected.subject || "Bez tematu"}</h2>
              <div data-slot="exports">
                {(session?.downloads ?? ["/sessions/" + agent + "?task=" + selected.id]).map(
                  (path, i) => (
                    <a
                      key={path}
                      href={path}
                      download={agent + "-" + selected.id.slice(0, 8) + "-" + (i + 1) + ".json"}
                    >
                      Pobierz JSON{(session?.downloads.length ?? 0) > 1 ? " " + (i + 1) : ""}
                    </a>
                  ),
                )}
              </div>
            </div>
            <p>
              {labels[selected.stage]}
              {selected.pr && " · PR #" + selected.pr} · {duration(selected.elapsed)} pracy ·{" "}
              Wywołania modelu · {selected.usage.calls} ·{" "}
              {selected.usage.missing
                ? "koszt niepełny"
                : "≈ $" + (selected.usage.nano / 1e9).toFixed(4)}
            </p>
            {parts.length > 1 && (
              <nav aria-label="Wątek">
                {parts.map((part, index) => (
                  <a
                    key={part.events[0]?.seq}
                    aria-current={current === part}
                    href={taskLink(selected) + "&message=" + part.events[0]?.seq + "#task"}
                  >
                    Wiadomość {index + 1}
                  </a>
                ))}
              </nav>
            )}
            {current ? (
              <div data-slot="split">
                <Timeline message={current} />
                <div data-slot="reader">
                  <Conversation message={current} />
                  <Replay
                    trace={trace}
                    from={from}
                    href={taskLink(selected) + "&message=" + current.events[0]?.seq}
                    result={result}
                  />
                </div>
              </div>
            ) : (
              <p>Nie można wyświetlić historii. Pobierz zapis sesji do analizy lokalnej.</p>
            )}
          </article>
        )}
      </div>
    </main>,
  );
  return new Response(
    '<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Przebiegi · adiunkt</title><style>' +
      dashboardCss +
      "</style><body>" +
      html +
      "</body></html>",
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
