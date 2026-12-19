import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";

import type { Agent, Card, Stage } from "./board.ts";

import { defaultAvatar } from "./avatar.ts";

const labels: Record<Stage, string> = {
  waiting: "Czekam na odpowiedź",
  queued: "W kolejce",
  working: "Pracuję",
  testing: "Sprawdzam zmiany",
  publishing: "Publikuję",
  ready: "Do decyzji",
  blocked: "Wstrzymano",
  failed: "Nie udało się",
  approve: "Opublikowano",
  reject: "Odrzucono",
  done: "Odpowiedziano",
  pr: "Na GitHubie",
};
const columns: readonly [string, Stage[]][] = [
  ["W kolejce", ["queued"]],
  ["W toku", ["working", "testing", "publishing"]],
  ["Do sprawdzenia", ["waiting", "ready", "blocked", "failed", "pr"]],
  ["Zakończone", ["approve", "reject", "done"]],
];
const date = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const style = `
*{box-sizing:border-box}body{margin:0;color:#201f25;background:#f8f8f7;--muted:#69686e;--line:#e4e3e1;--surface:white;--link:#155fc2;font:15px/1.45 system-ui,sans-serif}
main{width:min(1360px,93%);margin:0 auto}header,footer,h2{display:flex;align-items:center;justify-content:space-between;gap:12px}header{border-bottom:1px solid var(--line)}strong{font:inherit;font-weight:550;letter-spacing:-.01em}
nav{display:flex;align-items:center;gap:18px;min-width:0}nav a{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:5px 0}nav a:first-child,header strong{flex:none}header{padding:21px 0}h1,h2,h3,p{font-size:inherit;margin:0}h1{font-weight:450;color:var(--muted)}h2{font-weight:550;margin:30px 4px 16px}h2:before{content:"";width:9px;height:9px;border-radius:50%;background:#999}section:nth-child(2) h2:before{background:#678bcc}section:nth-child(3) h2:before{background:#ce9247}section:nth-child(4) h2:before{background:#519e81}
h2 span{margin-left:auto;font-weight:400}span,small,p{color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}p{padding:16px 4px}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px}article{padding:16px;border:1px solid var(--line);border-radius:16px;background:var(--surface);margin-bottom:12px;box-shadow:0 2px 3px #00000004}h3{font-weight:560;letter-spacing:-.01em;overflow-wrap:anywhere;margin:10px 0}article p{padding:0}footer{margin-top:14px;flex-wrap:wrap;font-size:14px}footer:empty{display:none}a{color:var(--link);text-decoration:none;border-radius:4px}a:hover{background:color-mix(in srgb,currentColor 7%,transparent)}a:focus-visible{outline:2px solid currentColor;outline-offset:4px}small{display:block;margin-top:8px}article[data-state=failed] span,article[data-state=blocked] span{color:#bc4939}
@media(prefers-color-scheme:dark){body{background:#171619;color:#f5f4f4;--surface:#222126;--muted:#b0adb7;--line:#38363e;--link:#80b8ff}article[data-state=failed] span,article[data-state=blocked] span{color:#ff9e86}}
@media(max-width:980px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:580px){main{width:90%}.grid{display:flex;flex-direction:column;gap:0}h2{margin:20px 2px 10px}section>p{padding:0 2px 8px}header{padding:17px 0}footer a{padding:7px 0}}

main{padding-bottom:100px}body{color-scheme:light dark}
.lane{min-height:110px;display:flow-root}.lane:empty:after{content:"Brak zadań";display:block;color:var(--muted);font-size:13px;border:1px dashed var(--line);border-radius:16px;text-align:center;padding:24px}
article{position:relative}.handle{touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;position:absolute;inset:0 0 auto auto;width:48px;height:48px;display:grid;place-items:center;color:var(--muted);font-size:19px;border-radius:14px}.handle:focus-visible{outline:2px solid currentColor}.overlay{rotate:1deg}.lane:has([data-dragging=true]){opacity:.9}section[data-over=true] .lane{background:color-mix(in srgb,var(--link) 6%,transparent);border-radius:16px}@media(prefers-reduced-motion:reduce){[data-slot=kanban-item]{transition:none!important}}[data-dragging=true]{opacity:.32}article.overlay{cursor:grabbing;box-shadow:0 10px 24px #1415231a}
.move{position:relative;display:inline-block;max-width:calc(100% - 36px)}.move:after{content:"⌄";color:var(--muted);margin-left:5px;font-size:12px}select{appearance:none;position:absolute;top:50%;left:-8px;transform:translateY(-50%);color:transparent;width:calc(100% + 16px);height:44px;cursor:pointer;border:none;background:none}option{color:CanvasText;background:Canvas}
output{display:block;color:var(--muted);font-size:13px;margin-top:8px}
@media(max-width:580px){.lane{min-height:56px}.lane:empty:after{padding:14px}}
.identity{display:flex;align-items:center;gap:4px;flex-shrink:0}#switch-agent{position:static;appearance:auto;width:auto;height:44px;transform:none;font:inherit;color:inherit;background:transparent;border:0;max-width:35vw}header{flex-wrap:wrap;gap:8px}nav{flex-wrap:wrap;gap:12px}
#identity button,input{color:inherit;font:inherit;border:0;background:transparent}#identity>button{padding:0;cursor:pointer}#identity [popover]{position:fixed;inset:64px auto auto 16px;margin:0;padding:8px;width:min(330px,92vw);border:1px solid var(--line);border-radius:16px;color:inherit;background:var(--surface);box-shadow:0 12px 40px #0002}
[data-slot=emoji-picker]{display:flex;flex-direction:column;height:min(360px,65dvh);font-weight:400}
[data-slot=emoji-picker-search]{padding:10px;width:100%;border-bottom:1px solid var(--line)}
[data-slot=emoji-picker-viewport]{position:relative;flex:1;min-height:0}
[data-slot=emoji-picker-category-header]{padding:10px;color:var(--muted);background:var(--surface);font-size:13px}
#identity [data-slot=emoji-picker-emoji]{cursor:pointer;width:min(37px,10vw);height:38px;font-size:21px;display:grid;place-items:center;padding:0;border-radius:9px}
#identity [data-active]{background:var(--line)}
`;
function item(h: Html.H<never>, task: Card, agent: Agent, repo: string, review: boolean) {
  const { stage, id, usage, pr } = task;
  const seconds = Math.round(task.elapsed / 1000);
  const time =
    seconds >= 60 ? Math.floor(seconds / 60) + " min " + (seconds % 60) + " s" : seconds + " s";
  const amount = usage.missing
    ? "koszt niepełny"
    : usage.nano < 100_000
      ? "< $0.0001"
      : "~$" + (usage.nano / 1e9).toFixed(4);
  return h.article
    .attr("id", id)
    .attr("data-state", stage)
    .children(
      h.span(labels[stage]),
      h.h3(task.subject || "Bez tematu"),
      h.p(date.format(task.created)),
      task.attempts ? h.small(time + " pracy" + (usage.calls ? " · " + amount : "")) : "",
      h.footer(
        pr && stage !== "pr" && review
          ? h.a.attr("href", "/?id=" + id + "&inbox=" + agent).children("Zobacz propozycję")
          : "",
        pr
          ? h.a.attr("href", "https://github.com/" + repo + "/pull/" + pr).children("PR #" + pr)
          : "",
      ),
    );
}
export async function boardPage(
  agent: Agent,
  cards: Card[] | null,
  repo: string,
  emoji = defaultAvatar,
  editable = false,
  website?: URL | null,
  review = true,
  choices: string[] = [],
) {
  const App = Html.component({
    name: "Board",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) =>
      h.main.class("proposal").children(
        h.header(
          h.div.class("identity").children(
            editable
              ? h.strong
                  .attr("id", "identity")
                  .attr("data-agent", agent)
                  .attr("data-emoji", emoji)
                  .attr("data-multiple", choices.length > 1 ? "yes" : "no")
                  .children(choices.length > 1 ? emoji : emoji + " " + agent)
              : h.strong(emoji + " " + agent),
            choices.length > 1
              ? h.select
                  .attr("id", "switch-agent")
                  .attr("aria-label", "Agent")
                  .children(
                    ...[agent, ...choices.filter((n) => n !== agent)].map((n) =>
                      h.option.attr("value", n).children(n),
                    ),
                  )
              : "",
          ),

          cards
            ? h.nav.attr("aria-label", "Projekt").children(
                h.a
                  .attr("href", "https://github.com/" + repo)
                  .attr("title", repo)
                  .children("GitHub"),
                h.a.attr("href", "/settings?edit=" + agent).children("ustawienia"),
                website ? h.a.attr("href", website.href).children(website.hostname) : "",
              )
            : h.h1("tablica zadań"),
        ),
        cards
          ? h.div.class("grid").children(
              ...columns.map(([label, states], index) => {
                const tasks = cards.filter((task) =>
                  task.lane === undefined ? states.includes(task.stage) : task.lane === index,
                );
                return h.section(
                  h.h2(label, h.span(String(tasks.length))),
                  h.div
                    .class("lane")
                    .attr("data-lane", String(index))
                    .children(...tasks.map((task) => item(h, task, agent, repo, review))),
                );
              }),
            )
          : h.p("Otwórz prywatny link z potwierdzenia e-mail. Link działa przez 30 dni."),
      ),
  });
  const { html } = await Effect.runPromise(
    HtmlServer.renderToHtml(App, {}).pipe(Effect.provideService(HtmlServer.Static, true)),
  );

  return new Response(
    `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${agent} · tablica zadań</title><style>${style}</style><body>${html}<script defer src="/gallery.js"></script></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
        "Content-Security-Policy": `default-src 'none'; img-src 'self' data:; script-src 'self'; connect-src 'self'${editable ? " https://cdn.jsdelivr.net/npm/emojibase-data@18.0.0/pl/" : ""}; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`,
      },
    },
  );
}
