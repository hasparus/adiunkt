import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Logout01Icon from "@hugeicons/core-free-icons/Logout01Icon";
import MailReply01Icon from "@hugeicons/core-free-icons/MailReply01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import ViewIcon from "@hugeicons/core-free-icons/ViewIcon";
import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";

import { markdown } from "./markdown.ts";

type State =
  | {
      replyTo: string;
      head: string;
      ready: boolean;
      preview: string | null;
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
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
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
body{margin:0;color:#242821;background:#fff;font:16px/1.5 system-ui,sans-serif}
main{width:min(100% - 40px,520px);margin:auto;padding:16px 0 calc(158px + env(safe-area-inset-bottom));overflow-wrap:anywhere}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:20px;color:#434940;font-weight:600}
button,a{font:inherit;color:inherit;cursor:pointer;background:none;padding:0;border:0;text-decoration:none}
button{min-height:44px;min-width:44px}
h1,h2,h3,small,code{font:inherit}
h1,h2{font-weight:650;margin:0}
p{margin:8px 0;color:#52574f;text-wrap:pretty}
figure{margin:28px 0 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
figure button{text-align:left;cursor:zoom-in}
small{display:block;color:#65695f;margin-bottom:8px}
figure img{display:block;width:100%;aspect-ratio:390/844;border-radius:8px}
.report h2{margin:0;font-weight:500}
.report button{display:flex;align-items:center;flex-direction:row-reverse;justify-content:space-between;width:100%;--size:18px}
.report button[aria-expanded=true]::before{transform:rotate(180deg)}
footer{position:fixed;inset:auto 0 calc(32px + env(safe-area-inset-bottom));width:fit-content;margin-inline:auto;display:flex;align-items:center;justify-content:center;gap:clamp(8px,3vw,16px);pointer-events:none}
footer :is(a,button,aside){pointer-events:auto}
footer>a,footer>button,button[value=approve],header button{display:grid;place-items:center;width:50px;height:50px;border-radius:50%}
header button{width:44px;height:44px;margin-right:-10px}
footer>a,footer>button,button[value=approve]{
 position:relative;
 border:1px solid #ffffff99;
 background:linear-gradient(145deg,#fffa,#f4f6f329 55%,#fff5);
 box-shadow:0 0 0 1px #2835291c,0 5px 14px #1e301f15,inset 0 1px 2px #fff,inset 0 -2px 4px #2b3c2a15;
 -webkit-backdrop-filter:blur(10px) saturate(135%);
 backdrop-filter:blur(10px) saturate(135%);
}
footer>a{bottom:27px}
footer>button,button[value=reject]{color:#953d29}
button[value=approve]{--size:29px;width:57px;height:57px;color:white;background:linear-gradient(145deg,#72a68c99,#18453188 65%,#447b6277),#174630df;box-shadow:0 0 0 1px #16382642,0 6px 16px #16382630,inset 0 1px 3px #ffffff94,inset 0 -2px 5px #0e2e2059}
footer aside{position:fixed;inset:auto 0 calc(134px + env(safe-area-inset-bottom));width:min(92%,460px);background:white;padding:16px;text-align:center;border:1px solid #deded8;border-radius:12px}
footer :is(a,button:not([value=reject]))::after{
 content:"";position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;
 background:conic-gradient(from -45deg,#fff,transparent 58deg,#162d211a 100deg,#ffffffb3 162deg,transparent 222deg,#20342421 270deg,#fff);
 mask:radial-gradient(closest-side,transparent calc(100% - 2px),black calc(100% - .8px));
}
@media (prefers-reduced-motion:no-preference){
 footer :is(a,button){transition:transform 150ms ease-out}
 footer :is(a,button)::after{transition:rotate 280ms ease-out}
 footer :is(a,button):hover::after{rotate:42deg}
 footer :is(a,button):active::after{rotate:78deg}
 footer :is(a,button):active{transform:translateY(-3px) scale(1.04)}
 @supports (animation-timeline:scroll()){
  @keyframes reflect{from{transform:rotate(-18deg)}to{transform:rotate(62deg)}}
  footer :is(a,button)::after{animation:reflect linear both;animation-timeline:scroll(root)}
 }
}
@supports (backdrop-filter:url("#lens")){
 body:has(#lens) footer:not(:has(canvas)) :is(a,button:not([value=reject])){backdrop-filter:blur(3px) url("#lens") saturate(135%)}
}
footer canvas{position:absolute;inset:auto -6px -6px;width:calc(100% + 12px);height:calc(100% + 46px);pointer-events:none;z-index:-1}
footer:has(canvas) :is(a,button:not([value=reject])){
 background:transparent;border:0;transform:none;backdrop-filter:none;-webkit-backdrop-filter:none;
 box-shadow:0 0 0 .7px #21353242,0 2px 3px #16292218,0 7px 12px -4px #0f231e45;
}
footer:has(canvas) :is(a,button:not([value=reject]))::before{position:relative;filter:drop-shadow(0 0 1px #fffa)}
footer:has(canvas) button[value=approve]::before{filter:drop-shadow(0 1px 1px #0036257a)}
footer:has(canvas) :is(a,button:not([value=reject]))::after{
 inset:0;background:none;mask:none;animation:none;rotate:none;z-index:-2;
 -webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);
}
@media (prefers-reduced-transparency:reduce){
 footer canvas{display:none}

 footer :is(a,button:not([value=reject])){background:white!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}
 footer button[value=approve]{background-color:#174630!important}
}
@media (forced-colors:active){
 footer canvas{display:none}
 footer :is(a,button){border:1px solid ButtonText!important;color:ButtonText!important;background:ButtonFace!important}
 :is(header,footer,.report) :is(button,a)::before{forced-color-adjust:none;background:ButtonText}
}
:focus-visible{outline:2px solid #47745b;outline-offset:2px}
.viewer{position:fixed;inset:0;background:#191a18;color:white;z-index:5}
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
${icon(".report button", ArrowDown01Icon)}
`;

function comparison(h: Html.H<never>, id: string, head: string) {
  function shot(side: string, label: string) {
    const url = "/" + side + "?id=" + encodeURIComponent(id) + "&v=" + encodeURIComponent(head);
    return h.a
      .attr("href", url)
      .attr("target", "_blank")
      .attr("rel", "noopener")
      .children(
        h.small(label),
        h.img.attr("src", url).attr("alt", "Powiększ widok strony: " + label),
      );
  }
  return h.figure(shot("before", "Przed"), shot("after", "Po"));
}

function decision(h: Html.H<never>, head: string, choice: "approve" | "reject", label: string) {
  return h.form.attr("method", "post").children(
    h.input.attr("type", "hidden").attr("name", "head").value(head),
    h.button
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
  if ("working" in state || !state.ready || !state.preview)
    return h.main(header, title, h.p("Sprawdzam zmiany. Gdy będą gotowe, dostaniesz e-mail."));
  const preview = new URL(state.preview);
  if (state.route) preview.pathname = state.route;
  const mailto =
    "mailto:" +
    state.replyTo +
    "?subject=" +
    encodeURIComponent("Re: " + subject.replaceAll(/[\r\n]/g, " "));
  return h.main(
    header,
    title,
    state.summary ? h.p(state.summary) : "",
    state.id ? comparison(h, state.id, state.head) : "",
    state.report?.trim()
      ? h.div
          .class("report")
          .attr("data-report", state.report)
          .children(h.article(...markdown(h, state.report)))
      : "",
    h.footer(
      h.button
        .attr("popovertarget", "discard")
        .attr("aria-label", "Odrzuć")
        .attr("title", "Odrzuć"),
      h.aside
        .attr("popover", "auto")
        .attr("id", "discard")
        .children(
          h.p("Zamknąć propozycję „", subject, "” bez publikacji?"),
          decision(h, state.head, "reject", "Tak, odrzuć"),
        ),
      h.a
        .attr("href", mailto)
        .attr("aria-label", "Odpisz na wiadomość")
        .attr("title", "Odpisz na wiadomość"),
      h.a
        .attr("href", preview.href)
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .attr("title", "Podgląd")
        .attr("aria-label", "Podgląd"),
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
    `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Propozycja zmian</title><style>${css}</style></head><body>${html}${"id" in state && state.id ? '<script defer src="/gallery.js"></script>' : ""}</body></html>`,
    {
      status: "error" in state ? 409 : 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' data:; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
