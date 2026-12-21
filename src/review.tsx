import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Logout01Icon from "@hugeicons/core-free-icons/Logout01Icon";
import MailReply01Icon from "@hugeicons/core-free-icons/MailReply01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import ViewIcon from "@hugeicons/core-free-icons/ViewIcon";
import { renderToStaticMarkup } from "react-dom/server.edge";

import type { Attachment } from "./media.ts";

import { icon } from "./icon.ts";
import { Markdown } from "./markdown.tsx";

type State =
  | {
      replyTo: string;
      head: string;
      ready: boolean;
      preview: string | null;
      media?: Attachment[];
      subject: string;
      summary?: string;
      report?: string;
      route?: string;
      id?: string;
    }
  | { working: true; subject: string; problem?: string }
  | { signedIn: true }
  | { rejected: true }
  | { merged: true }
  | { error: true };

const css = `
*{box-sizing:border-box}
html{
 color-scheme:light dark;
 --page:white;--surface:white;--ink:#242821;--header:#434940;--copy:#52574f;--muted:#65695f;
 --line:#deded8;--rim:#23332b1c;--focus:#47745b;--danger:#953d29;--blend:multiply
}
@media (prefers-color-scheme:dark){
 html{
  --page:#141615;--surface:#292c2a;--ink:#f4f6f3;--header:#e0e4df;--copy:#c4c9c3;--muted:#abb2ab;
  --line:#474c48;--rim:#e8ffef26;--focus:#93d4b0;--danger:#ffa38e;--blend:screen
 }
}
body{margin:0;color:var(--ink);background:var(--page);font:16px/1.5 system-ui,sans-serif}
main{width:min(100% - 40px,520px);margin:auto;padding-top:16px;overflow-wrap:anywhere}
.proposal{background:var(--page);min-height:calc(100svh - 16px);padding-bottom:calc(191px + env(safe-area-inset-bottom))}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:20px;color:var(--header);font-weight:600}
button,a{font:inherit;color:inherit;cursor:pointer;background:none;padding:0;border:0;text-decoration:none}
button{min-height:44px;min-width:44px}
h1,h2,h3,small,code{font:inherit}
h1,h2{font-weight:650;margin:0}
p{margin:8px 0;color:var(--copy);text-wrap:pretty}
figure{margin:28px 0 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
figure button{text-align:left;cursor:zoom-in}
small{display:block;color:var(--muted);margin-bottom:8px}
figure img,video{display:block;width:100%;height:auto;border-radius:8px}
figure>:only-child{grid-column:1/-1}
video{max-height:70svh;margin:8px 0 16px}
article h2{margin-top:20px}
article :is(ul,ol){padding-left:1.25em;margin:8px 0;color:var(--copy)}
footer{
 --diameter:55px;--primary:63px;--radius:89px;
 --offset:calc((var(--primary) - var(--diameter)) / 2);
 --diagonal:calc(var(--offset) + var(--radius) * cos(45deg));
 --right:calc(max(21px,50% - 260px) + env(safe-area-inset-right));
 --bottom:calc(21px + env(safe-area-inset-bottom));
 --size-of-menu:calc(var(--diameter) + var(--radius) + var(--offset));
 --origin:inset(calc(100% - var(--diameter) - var(--offset)) calc(var(--radius) + var(--offset)) var(--offset) calc(100% - var(--size-of-menu)) round 28px);
 --ease:cubic-bezier(.23,1,.32,1);
 position:fixed;right:var(--right);bottom:var(--bottom);
 width:var(--size-of-menu);aspect-ratio:1;pointer-events:none
}
footer :is(a,button,aside){pointer-events:auto}
footer :is(a,button){-webkit-tap-highlight-color:transparent}
main:has(#discard:popover-open) .proposal{pointer-events:none;interactivity:inert}
.action,header button{display:grid;place-items:center;width:var(--diameter,44px);aspect-ratio:1;border-radius:50%}
header button{margin-right:-10px}
.action{box-shadow:0 0 0 1px var(--rim)}
.action::before{position:relative;z-index:3;pointer-events:none}
footer>.action::before{mix-blend-mode:var(--blend)}
.action:focus-visible{outline:2px solid var(--ink);box-shadow:0 0 0 5px var(--page)}
footer>form{position:absolute;bottom:0;right:0}
footer>.action{position:absolute;bottom:var(--offset);right:var(--offset)}
footer>form .action{position:relative}
footer>button.action{right:calc(var(--radius) + var(--offset))}
footer>a:first-of-type{right:var(--diagonal);bottom:var(--diagonal)}
footer>a[target]{bottom:calc(var(--radius) + var(--offset))}
button[value=reject]{color:var(--danger)}
button[value=approve]{width:var(--primary);--size:28px;color:white;--fallback:#164735}
button[value=approve]:where(:has([data-liquid-glass]))::after{
 content:"";position:absolute;inset:1px;border-radius:inherit;pointer-events:none;z-index:2;
 background:linear-gradient(150deg,#113d3154,#002b20a3 52%,#0048375e)
}
.action:not(:has([data-liquid-glass])),.action:has([data-glass-strategy=pending]){background:var(--fallback,var(--surface))}
#discard{
 position:fixed;inset:auto var(--right) var(--bottom) auto;margin:0;
 width:min(320px,100% - var(--right) - 16px - env(safe-area-inset-left));
 padding:0;border:0;overflow:visible;background:none;color:var(--ink);
 filter:drop-shadow(0 5px 14px #0000001c) drop-shadow(0 1px 2px #0000000d)
}
#discard::backdrop{pointer-events:auto;background:#11151012}
#discard:not(:popover-open) button{pointer-events:none}
#discard section{
 background:var(--surface);border-radius:26px;box-shadow:inset 0 0 0 1px var(--rim);
 max-height:calc(100dvh - var(--bottom) - 12px);overflow:auto;
 clip-path:inset(0 round 26px)
}
#discard section>div{padding:19px 14px 14px}
#discard h2,#discard p{margin:0 6px}
#discard p{margin-top:3px}
#discard .choices{margin-top:18px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
#discard button{width:100%;border-radius:22px;font-weight:550;background:color-mix(in srgb,currentColor 7%,transparent)}
#discard button[value=reject]{background:color-mix(in srgb,currentColor 11%,transparent)}
@media (hover:hover) and (pointer:fine){
 #discard button:hover{background:color-mix(in srgb,currentColor 16%,transparent)}
}
footer:has(:popover-open) .action{pointer-events:none;visibility:hidden;opacity:0}
@media (prefers-reduced-motion:no-preference){
 footer>a:first-of-type{--travel-x:calc(var(--diagonal) - var(--offset));--travel-y:var(--travel-x)}
 footer>a:last-of-type{--travel-y:var(--radius)}
 footer:has(:popover-open)>form .action,footer:has(:popover-open)>a{
  transform:translate(var(--travel-x,0px),var(--travel-y,0px)) scale(.24)
 }
 .action{transition:transform 190ms var(--ease),opacity 160ms ease-out,visibility 160ms,scale 140ms ease-out}
 footer>button.action{transition:scale 140ms ease-out,opacity 100ms ease-out 125ms}
 footer:has(:popover-open)>button.action{transition:scale 140ms ease-out,opacity 100ms ease-out,visibility 100ms}
 footer:not(:has(:popover-open)) :is(a.action,form .action){transition-delay:60ms,60ms,0ms,0ms}
 #discard::backdrop{opacity:0;transition:opacity 160ms ease-out,display 160ms allow-discrete,overlay 160ms allow-discrete}
 #discard:popover-open::backdrop{opacity:1}
 #discard{transition:display 240ms allow-discrete,overlay 240ms allow-discrete}
 #discard section{transition:clip-path 240ms cubic-bezier(.32,0,.1,1),opacity 80ms ease-out}
 #discard section>div{transition:opacity 110ms ease-out 130ms,transform 110ms var(--ease) 130ms}
 #discard button{transition:transform 140ms ease-out}
 #discard button:active{transform:scale(.97)}
 #discard:not(:popover-open) section{clip-path:var(--origin);opacity:0;transition:clip-path 240ms ease-in-out,opacity 80ms ease-out 160ms}
 #discard:not(:popover-open) section>div{opacity:0;transform:translateY(6px);transition:opacity 65ms ease-out,transform 100ms ease-out}
 @starting-style{
  #discard:popover-open::backdrop{opacity:0}
  #discard:popover-open section{clip-path:var(--origin);opacity:0}
  #discard:popover-open section>div{opacity:0;transform:translateY(6px)}
 }
}
@keyframes wait-for-glass{from,to{visibility:hidden;opacity:0}}
@keyframes rise{from{opacity:0;translate:0 12px;filter:blur(2px);visibility:hidden}}
@media (scripting:enabled){
 .proposal:has(figure)+footer:not(.ready){animation:wait-for-glass 900ms}
}
@media (prefers-reduced-motion:no-preference){
 footer.ready .action{animation:rise 210ms var(--ease) var(--delay,0ms) backwards}
 footer>a:first-of-type{--delay:20ms}
 footer>a:last-of-type{--delay:36ms}
 button[value=approve]{--delay:48ms}
 .action:active{scale:.97}
}
@media (prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active){
 .proposal:has(figure)+footer:not(.ready){animation:none}
 .action{box-shadow:0 0 0 1px currentColor;background:var(--fallback,var(--surface))}
 footer>.action::before{mix-blend-mode:normal}
 [data-liquid-glass]{display:none}
 button[value=approve]::after{display:none}
}
@media (forced-colors:active){
 .action{border:1px solid ButtonText;color:ButtonText;background:ButtonFace}
 .action:focus-visible{outline-color:Highlight}
 :is(header,footer) :is(button,a)::before{forced-color-adjust:none;background:ButtonText}
}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.viewer{position:fixed;inset:0;background:var(--page);color:var(--ink);z-index:5}
.slides{height:100%;display:flex}
.slide{flex:0 0 100%;height:100%;padding:56px 0 74px}
.slide img{display:block;width:100%;height:100%;object-fit:contain}
.viewer button{font:inherit}
.viewer>button{position:absolute;top:6px;right:12px}
.controls{position:absolute;bottom:max(12px,env(safe-area-inset-bottom));width:100%;display:flex;align-items:center;justify-content:space-evenly}
${icon("header button", Logout01Icon)}
${icon("footer>button", Cancel01Icon)}
${icon('footer a[href^="mailto"]', MailReply01Icon)}
${icon("footer a[target]", ViewIcon)}
${icon("button[value=approve]", Tick02Icon)}
`;

function Comparison({
  id,
  head,
  inbox,
  media,
}: {
  id: string;
  head: string;
  inbox: string;
  media: Attachment[] | undefined;
}) {
  const file = (name: string) =>
    "/" +
    (media ? "media" : name) +
    "?id=" +
    encodeURIComponent(id) +
    "&v=" +
    encodeURIComponent(head) +
    (media ? "&file=" + encodeURIComponent(name) : "") +
    "&inbox=" +
    inbox;
  const items = media ?? [
    { id: "before", label: "Przed" },
    { id: "after", label: "Po" },
  ];
  const photos = items.filter((item) => !item.id.endsWith(".webm"));
  const videos = items.filter((item) => item.id.endsWith(".webm"));
  return (
    <>
      {photos.length > 0 && (
        <figure>
          {photos.map((item) => (
            <a key={item.id} href={file(item.id)} target="_blank" rel="noopener">
              <small>{item.label}</small>
              <img
                src={file(item.id)}
                alt={"Powiększ widok strony: " + item.label}
                loading="lazy"
              />
            </a>
          ))}
        </figure>
      )}
      {videos.map((item) => (
        <div key={item.id}>
          <small>{item.label}</small>
          <video
            src={file(item.id)}
            controls
            muted
            playsInline
            preload="metadata"
            aria-label={item.label}
          />
        </div>
      ))}
    </>
  );
}

function Decision({ head, choice }: { head: string; choice: "approve" | "reject" }) {
  const label = choice === "approve" ? "Opublikuj" : "Odrzuć";
  return (
    <form method="post">
      <input type="hidden" name="head" value={head} />
      <button
        className={choice === "approve" ? "action" : ""}
        type="submit"
        name="choice"
        value={choice}
        title={label}
        aria-label={label}
      >
        {choice === "reject" ? label : null}
      </button>
    </form>
  );
}

function ReviewPage({ state, agent, inbox }: { state: State; agent: string; inbox: string }) {
  const board = "/tasks/" + inbox;
  const header = (
    <header>
      <a href={board}>{agent}</a>
      <form action="/logout" method="post">
        <button type="submit" title="Wyloguj się" aria-label="Wyloguj się" />
      </form>
    </header>
  );
  if ("signedIn" in state)
    return (
      <main>
        {header}
        <h1>
          <a href={board}>tablica zadań</a>
        </h1>
        <p>Otwórz link z wiadomości, aby zobaczyć zmiany.</p>
      </main>
    );
  if ("rejected" in state)
    return (
      <main>
        {header}
        <h1>Propozycja odrzucona</h1>
        <p>Strona pozostaje bez zmian.</p>
      </main>
    );
  if ("error" in state)
    return (
      <main>
        {header}
        <h1>Nie udało się sprawdzić stanu zmian</h1>
        <p>Otwórz najnowszą wiadomość lub spróbuj ponownie.</p>
        <section>
          <a href="">Sprawdź ponownie</a>
        </section>
      </main>
    );
  if ("merged" in state)
    return (
      <main>
        {header}
        <h1>Zmiany zatwierdzone</h1>
        <p>Aktualizacja strony może potrwać kilka minut.</p>
      </main>
    );
  const subject = state.subject.trim() || "Zmiany na stronie";
  const title = <h1>{subject}</h1>;
  if ("working" in state && state.problem)
    return (
      <main>
        {header}
        {title}
        <p>Publikacja wstrzymana</p>
        <p>{state.problem}</p>
      </main>
    );
  if ("working" in state || !state.ready || (!state.preview && !state.media))
    return (
      <main>
        {header}
        {title}
        <p>Sprawdzam zmiany. Gdy będą gotowe, dostaniesz e-mail.</p>
      </main>
    );
  const preview = state.preview ? new URL(state.preview) : null;
  if (state.route && preview) preview.pathname = state.route;
  const mailto =
    "mailto:" +
    state.replyTo +
    "?subject=" +
    encodeURIComponent("Re: " + subject.replaceAll(/[\r\n]/g, " "));
  return (
    <main>
      <div className="proposal">
        {header}
        {title}
        {state.summary && <p>{state.summary}</p>}
        {state.id && (
          <Comparison id={state.id} head={state.head} inbox={inbox} media={state.media} />
        )}
        {state.report?.trim() && (
          <article>
            <Markdown source={state.report} />
          </article>
        )}
      </div>
      <footer>
        <button
          type="button"
          className="action"
          popoverTarget="discard"
          aria-label="Odrzuć"
          title="Odrzuć"
        />
        <aside
          popover="auto"
          id="discard"
          role="dialog"
          aria-labelledby="discard-title"
          aria-describedby="discard-description"
        >
          <section>
            <div>
              <h2 id="discard-title">Odrzucić propozycję?</h2>
              <p id="discard-description">Strona pozostanie bez zmian.</p>
              <div className="choices">
                <Decision head={state.head} choice="reject" />
                <button type="button" popoverTarget="discard" popoverTargetAction="hide" autoFocus>
                  Anuluj
                </button>
              </div>
            </div>
          </section>
        </aside>
        <a
          className="action"
          href={mailto}
          aria-label="Odpisz na wiadomość"
          title="Odpisz na wiadomość"
        />
        {preview && (
          <a
            className="action"
            href={preview.href}
            target="_blank"
            rel="noopener noreferrer"
            title="Podgląd"
            aria-label="Podgląd"
          />
        )}
        <Decision head={state.head} choice="approve" />
      </footer>
    </main>
  );
}

export async function renderReview(state: State, agent = "adiunkt", inbox = "adiunkt") {
  const html = renderToStaticMarkup(<ReviewPage state={state} agent={agent} inbox={inbox} />);
  return new Response(
    `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Propozycja zmian</title><style>${css}</style></head><body>${html}${"id" in state && state.id ? '<script defer src="/gallery.js"></script>' : ""}</body></html>`,
    {
      status: "error" in state ? 409 : 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' data:; media-src 'self'; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
