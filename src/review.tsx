import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Logout01Icon from "@hugeicons/core-free-icons/Logout01Icon";
import MailReply01Icon from "@hugeicons/core-free-icons/MailReply01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import ViewIcon from "@hugeicons/core-free-icons/ViewIcon";
import { renderToStaticMarkup } from "react-dom/server.edge";

import type { Attachment } from "./media.ts";

import { editorial } from "./editorial.ts";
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
body:has(.proposal),.proposal{
 background:radial-gradient(circle,color-mix(in srgb,var(--ink) 10%,transparent) .45px,transparent .9px) center top/16px 16px var(--page)
}
.proposal{min-height:calc(100svh - 16px);padding-bottom:calc(191px + env(safe-area-inset-bottom))}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:20px;color:var(--header);font-weight:600}
button,a{font:inherit;color:inherit;cursor:pointer;background:none;padding:0;border:0;text-decoration:none}
button{min-height:44px;min-width:44px}
h1,h2,h3,small,code{font:inherit}
h1,h2{font-weight:650;margin:0}
p{margin:8px 0;color:var(--copy);text-wrap:pretty}
.gallery{margin:28px 0 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.gallery figure{margin:0}
.gallery .elb-trigger{display:block;width:100%;overflow:hidden;border-radius:8px;cursor:zoom-in;scroll-margin:20px}
.gallery figcaption{width:fit-content;margin:8px auto 0;font-size:.9375rem;text-align:center;color:var(--muted)}
small{display:block;color:var(--muted);margin-bottom:8px}
.gallery img,video{display:block;width:100%;height:auto;border-radius:8px}
.gallery>:only-child{grid-column:1/-1}
video{max-height:70svh;margin:8px 0 16px}
article h2{margin-top:20px}
article :is(ul,ol){padding-left:1.25em;margin:8px 0;color:var(--copy)}
footer{
 --diameter:55px;--primary:63px;--radius:89px;
 --offset:calc((var(--primary) - var(--diameter)) / 2);
 --start:0deg;
 --reject-x:calc(var(--offset) + round(nearest,var(--radius) * cos(var(--start)),1px));
 --reject-y:calc(var(--offset) + round(nearest,var(--radius) * sin(var(--start)),1px));
 --right:calc(max(21px,50% - 260px) + env(safe-area-inset-right));
 --bottom:calc(21px + env(safe-area-inset-bottom));
 --size-of-menu:calc(var(--diameter) + var(--radius) + var(--offset));
 --origin:inset(calc(100% - var(--diameter) - var(--reject-y)) var(--reject-x) var(--reject-y) calc(100% - var(--diameter) - var(--reject-x)) round 28px);
 --ease:cubic-bezier(.23,1,.32,1);
 position:fixed;right:var(--right);bottom:var(--bottom);
 width:var(--size-of-menu);aspect-ratio:1;pointer-events:none
}
footer:has(>a:only-of-type){--start:15deg}
footer>a.action:only-of-type{--angle:calc(90deg - var(--start))}
footer :is(a,button,aside){pointer-events:auto}
footer :is(a,button){-webkit-tap-highlight-color:transparent}
main:has(#discard:popover-open) .proposal{pointer-events:none;interactivity:inert}
.action,header button{display:grid;place-items:center;width:var(--diameter,44px);aspect-ratio:1;border-radius:50%}
header button{margin-right:-10px}
.action::before{position:relative;z-index:3;pointer-events:none}
footer>.action::before{mix-blend-mode:var(--blend)}
.action:focus-visible{outline:2px solid var(--ink);box-shadow:0 0 0 5px var(--page)}
footer>form{position:absolute;bottom:0;right:0}
footer>.action{position:absolute}
footer>a.action{
 --angle:45deg;
 --travel-x:round(nearest,var(--radius) * cos(var(--angle)),1px);
 --travel-y:round(nearest,var(--radius) * sin(var(--angle)),1px);
 right:calc(var(--offset) + var(--travel-x));bottom:calc(var(--offset) + var(--travel-y))
}
footer>a.action[target]{--angle:90deg}
footer>form .action{position:relative}
footer>button.action{right:var(--reject-x);bottom:var(--reject-y)}
button[value=reject]{color:var(--danger)}
button[value=approve]{width:var(--primary);--size:27px;color:white;--fallback:#164735}
button[value=approve]:where(:has([data-liquid-glass]))::after{
 content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:2;
 background:linear-gradient(150deg,#113d3154,#002b20a3 52%,#0048375e)
}
.action:not(:has([data-liquid-glass])),.action:has([data-glass-strategy=pending]){box-shadow:0 2px 8px #0002;background:var(--fallback,var(--surface))}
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
 footer:has(:popover-open)>form .action,footer:has(:popover-open)>a{
  transform:translate(var(--travel-x,0px),var(--travel-y,0px)) scale(.24)
 }
 main{--spring:linear(0,.084,.257,.445,.623,.765,.873,.948,.996,1.022,1.032,1.031,1.025,1.017,1.01,1.004,1)}
 :is(.action,.proposal header button,#discard button){--tap:100ms var(--spring)}
 :is(.action,.proposal header button,#discard button):active{--tap:75ms var(--spring)}
 .proposal header button,#discard button{transition:scale var(--tap)}
 @media (hover:hover) and (pointer:fine){
  :is(.action,.proposal header button):hover{scale:1.018}
  #discard button:hover{scale:1.012}
 }
 :is(.action,.proposal header button):active{scale:.965}
 #discard button:active{scale:.98}
 .action{transition:transform 190ms var(--ease),opacity 160ms ease-out,visibility 160ms,scale var(--tap)}
 footer>button.action{transition:scale var(--tap),opacity 100ms ease-out 125ms}
 footer:has(:popover-open)>button.action{transition:scale var(--tap),opacity 100ms ease-out,visibility 100ms}
 footer:not(:has(:popover-open)) :is(a.action,form .action){transition-delay:60ms,60ms,0ms,0ms}
 #discard::backdrop{opacity:0;transition:opacity 160ms ease-out,display 160ms allow-discrete,overlay 160ms allow-discrete}
 #discard:popover-open::backdrop{opacity:1}
 #discard{transition:display 240ms allow-discrete,overlay 240ms allow-discrete}
 #discard section{transition:clip-path 240ms cubic-bezier(.32,0,.1,1),opacity 80ms ease-out}
 #discard section>div{transition:opacity 110ms ease-out 130ms,transform 110ms var(--ease) 130ms}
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
 .proposal:has(.gallery)+footer:not(.ready){animation:wait-for-glass 900ms}
}
@media (prefers-reduced-motion:no-preference){
 footer.ready .action{animation:rise 210ms var(--ease) var(--delay,0ms) backwards}
 footer>a:first-of-type{--delay:20ms}
 footer>a:last-of-type{--delay:36ms}
 button[value=approve]{--delay:48ms}
}
@media (prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active){
 body:has(.proposal),.proposal{background-image:none}
 .proposal:has(.gallery)+footer:not(.ready){animation:none}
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
${editorial}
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
        <div className="gallery">
          {photos.map((item) => (
            <figure key={item.id}>
              <a href={file(item.id)} target="_blank" rel="noopener">
                <img
                  src={file(item.id)}
                  alt={"Powiększ widok strony: " + item.label}
                  loading="lazy"
                />
              </a>
              <figcaption>{item.label}</figcaption>
            </figure>
          ))}
        </div>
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
