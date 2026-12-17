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
main{width:min(100% - 40px,520px);margin:auto;padding-top:16px;overflow-wrap:anywhere}
.proposal{background:white;min-height:calc(100svh - 16px);padding-bottom:calc(158px + env(safe-area-inset-bottom))}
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
article h2{margin-top:20px}
article :is(ul,ol){padding-left:1.25em;margin:8px 0;color:#52574f}
footer{position:fixed;inset:auto 0 calc(32px + env(safe-area-inset-bottom));width:fit-content;margin-inline:auto;display:flex;align-items:center;justify-content:center;gap:clamp(8px,3vw,16px);pointer-events:none}
footer :is(a,button,aside){pointer-events:auto}
.action,header button{display:grid;place-items:center;width:50px;height:50px;border-radius:50%}
header button{width:44px;height:44px;margin-right:-10px}
.action{position:relative;box-shadow:0 0 0 1px #23332b1c}
.action::before{position:relative;z-index:3;pointer-events:none}
footer>a{bottom:27px}
footer>button,button[value=reject]{color:#953d29}
button[value=approve]{--size:29px;width:57px;height:57px;color:white;--fallback:#174630}
.action:not(:has([data-liquid-glass])){background:var(--fallback,white)}
footer aside{position:fixed;inset:auto 0 calc(134px + env(safe-area-inset-bottom));width:min(92%,460px);background:white;padding:16px;text-align:center;border:1px solid #deded8;border-radius:12px}
@media (prefers-reduced-motion:no-preference){
 .action{transition:transform 140ms ease-out}
 .action:active{transform:scale(.97)}
}
@media (prefers-reduced-transparency:reduce),(forced-colors:active){
 [data-liquid-glass]{display:none}
 .action{background:var(--fallback,white)}
}
@media (forced-colors:active){
 .action{border:1px solid ButtonText;color:ButtonText;background:ButtonFace}
 :is(header,footer) :is(button,a)::before{forced-color-adjust:none;background:ButtonText}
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
    h.div
      .class("proposal")
      .children(
        header,
        title,
        state.summary ? h.p(state.summary) : "",
        state.id ? comparison(h, state.id, state.head) : "",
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
        .children(
          h.p("Zamknąć propozycję „", subject, "” bez publikacji?"),
          decision(h, state.head, "reject", "Tak, odrzuć"),
        ),
      h.a
        .class("action")
        .attr("href", mailto)
        .attr("aria-label", "Odpisz na wiadomość")
        .attr("title", "Odpisz na wiadomość"),
      h.a
        .class("action")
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
          "default-src 'none'; img-src 'self' data:; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
