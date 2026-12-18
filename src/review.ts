import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Logout01Icon from "@hugeicons/core-free-icons/Logout01Icon";
import MailReply01Icon from "@hugeicons/core-free-icons/MailReply01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import ViewIcon from "@hugeicons/core-free-icons/ViewIcon";
import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";

import type { Attachment } from "./media.ts";

import { markdown } from "./markdown.ts";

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

function icon(selector: string, paths: typeof ViewIcon) {
  const svg = encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
      paths.map(([, attrs]) => '<path d="' + attrs.d + '"/>').join("") +
      "</svg>",
  );
  return (
    selector +
    '::before{content:"";width:var(--size,23px);height:var(--size,23px);background:currentColor;mask:url("data:image/svg+xml,' +
    svg +
    '") center/contain no-repeat}'
  );
}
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

function comparison(h: Html.H<never>, id: string, head: string, media?: Attachment[]) {
  const file = (name: string) =>
    "/media?id=" +
    encodeURIComponent(id) +
    "&v=" +
    encodeURIComponent(head) +
    "&file=" +
    encodeURIComponent(name);
  function shot(side: string, label: string) {
    const url = media
      ? file(side)
      : "/" + side + "?id=" + encodeURIComponent(id) + "&v=" + encodeURIComponent(head);
    return h.a
      .attr("href", url)
      .attr("target", "_blank")
      .attr("rel", "noopener")
      .children(
        h.small(label),
        h.img.attr("src", url).attr("alt", "Powiększ widok strony: " + label),
      );
  }
  if (media) {
    const photos = media.filter((item) => item.id.endsWith(".jpg"));
    const videos = media.filter((item) => item.id.endsWith(".webm"));
    return h.div(
      photos.length > 0 ? h.figure(...photos.map((item) => shot(item.id, item.label))) : "",
      ...videos.map((item) =>
        h.div(
          h.small(item.label),
          h.video
            .attr("src", file(item.id))
            .attr("controls", "")
            .attr("playsinline", "")
            .attr("preload", "metadata")
            .attr("aria-label", item.label),
        ),
      ),
    );
  }
  return h.figure(shot("before", "Przed"), shot("after", "Po"));
}

function decision(h: Html.H<never>, head: string, choice: "approve" | "reject", label: string) {
  return h.form.attr("method", "post").children(
    h.input.attr("type", "hidden").attr("name", "head").value(head),
    h.button
      .class(choice === "approve" ? "action" : "")
      .attr("type", "submit")
      .attr("name", "choice")
      .attr("value", choice)
      .attr("title", label)
      .attr("aria-label", label)
      .children(choice === "reject" ? label : ""),
  );
}

function view(h: Html.H<never>, state: State, agent: string) {
  const logout = h.form
    .attr("action", "/logout")
    .attr("method", "post")
    .children(h.button.attr("title", "Wyloguj się").attr("aria-label", "Wyloguj się"));
  const header = h.header(agent, logout);
  if ("signedIn" in state)
    return h.main(
      header,
      h.h1("Zalogowano"),
      h.p("Otwórz link z wiadomości, aby zobaczyć zmiany."),
    );
  if ("rejected" in state)
    return h.main(header, h.h1("Propozycja odrzucona"), h.p("Strona pozostaje bez zmian."));
  if ("error" in state)
    return h.main(
      header,
      h.h1("Nie udało się sprawdzić stanu zmian"),
      h.p("Otwórz najnowszą wiadomość lub spróbuj ponownie."),
      h.section(h.a.attr("href", "").children("Sprawdź ponownie")),
    );
  if ("merged" in state)
    return h.main(
      header,
      h.h1("Zmiany zatwierdzone"),
      h.p("Aktualizacja strony może potrwać kilka minut."),
    );
  const subject = state.subject.trim() || "Zmiany na stronie";
  const title = h.h1(subject);
  if ("working" in state && state.problem)
    return h.main(header, title, h.p("Publikacja wstrzymana"), h.p(state.problem));
  if ("working" in state || !state.ready || (!state.preview && !state.media))
    return h.main(header, title, h.p("Sprawdzam zmiany. Gdy będą gotowe, dostaniesz e-mail."));
  const preview = state.preview ? new URL(state.preview) : null;
  if (state.route && preview) preview.pathname = state.route;
  const mailto =
    "mailto:" +
    state.replyTo +
    "?subject=" +
    encodeURIComponent("Re: " + subject.replaceAll(/[\r\n]/g, " "));
  return h.main(
    h.div
      .class("proposal")
      .children(
        header,
        title,
        state.summary ? h.p(state.summary) : "",
        state.id ? comparison(h, state.id, state.head, state.media) : "",
        state.report?.trim() ? h.article(...markdown(h, state.report)) : "",
      ),
    h.footer(
      h.button
        .class("action")
        .attr("popovertarget", "discard")
        .attr("aria-label", "Odrzuć")
        .attr("title", "Odrzuć"),
      h.aside
        .attr("popover", "auto")
        .attr("id", "discard")
        .attr("role", "dialog")
        .attr("aria-labelledby", "discard-title")
        .attr("aria-describedby", "discard-description")
        .children(
          h.section(
            h.div(
              h.h2.attr("id", "discard-title").children("Odrzucić propozycję?"),
              h.p.attr("id", "discard-description").children("Strona pozostanie bez zmian."),
              h.div
                .class("choices")
                .children(
                  decision(h, state.head, "reject", "Odrzuć"),
                  h.button
                    .attr("type", "button")
                    .attr("popovertarget", "discard")
                    .attr("popovertargetaction", "hide")
                    .attr("autofocus", "")
                    .children("Anuluj"),
                ),
            ),
          ),
        ),
      h.a
        .class("action")
        .attr("href", mailto)
        .attr("aria-label", "Odpisz na wiadomość")
        .attr("title", "Odpisz na wiadomość"),
      preview
        ? h.a
            .class("action")
            .attr("href", preview.href)
            .attr("target", "_blank")
            .attr("rel", "noopener noreferrer")
            .attr("title", "Podgląd")
            .attr("aria-label", "Podgląd")
        : "",
      decision(h, state.head, "approve", "Opublikuj"),
    ),
  );
}

export async function renderReview(state: State, agent = "adiunkt") {
  const App = Html.component({
    name: "Review",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => view(h, state, agent),
  });
  const { html } = await Effect.runPromise(
    HtmlServer.renderToHtml(App, {}).pipe(Effect.provideService(HtmlServer.Static, true)),
  );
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
