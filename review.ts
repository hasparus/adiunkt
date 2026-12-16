import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import { marked, type Token, type Tokens } from "marked";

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

function icon(selector: string, path: string) {
  const svg = encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      path +
      '"/></svg>',
  );
  return (
    selector +
    '::before{content:"";width:23px;height:23px;background:currentColor;mask:url("data:image/svg+xml,' +
    svg +
    '") center/contain no-repeat}'
  );
}
const css = `
*{box-sizing:border-box}
body{margin:0;color:#242821;background:#fff;font:16px/1.5 system-ui,sans-serif}
main{width:min(100% - 40px,520px);margin:auto;padding:16px 0 calc(120px + env(safe-area-inset-bottom));overflow-wrap:anywhere}
header{display:flex;align-items:center;justify-content:space-between;margin-bottom:26px;color:#516453;font:23px Georgia,serif;letter-spacing:-.05em}
button,a,summary{font:inherit;color:inherit;cursor:pointer;background:none;padding:0;border:0;text-decoration:none}
button{min-height:44px;min-width:44px}
h1{font:normal clamp(32px,6vw,42px)/1.14 Georgia,serif;letter-spacing:-.04em;margin:0;text-wrap:balance}
p{margin:10px 0;color:#52574f;text-wrap:pretty}
figure{margin:28px 0 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
figure button{text-align:left;cursor:zoom-in}
small{display:block;color:#65695f;font:500 13px system-ui;margin-bottom:8px}
figure img{display:block;width:100%;aspect-ratio:390/844;border-radius:8px}
main>details summary{padding:12px 0;font-size:14px;color:#565e54}
h2{font-size:16px}
footer{position:fixed;inset:auto 0 0;background:white;box-shadow:0 -1px #171e1418;padding:8px 0 calc(8px + env(safe-area-inset-bottom));display:grid;grid-template-columns:repeat(4,min(25%,140px));justify-content:center}
footer :is(a,summary,button),header button{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:5px;font:500 12px system-ui;width:100%;min-height:60px;border-radius:10px}
header button{height:44px;min-height:44px;margin-right:-10px;font-size:0;gap:0}
summary::-webkit-details-marker{display:none}
footer summary{color:#954435}
button[value=approve]{color:#1f6042;font-weight:650}
footer aside{position:absolute;bottom:100%;left:0;right:0;background:white;padding:16px 24px;text-align:center;box-shadow:0 -10px 25px #10201110}
button[value=reject]{color:#954435}
footer :is(a,summary,button):hover,header button:hover,footer details[open] summary{background:#f5f6f3}
:focus-visible{outline:2px solid #47745b;outline-offset:2px}
.viewer{position:fixed;inset:0;background:#191a18;color:white;z-index:5}
.slides{height:100%;display:flex}
.slide{flex:0 0 100%;height:100%;padding:56px 0 74px}
.slide img{display:block;width:100%;height:100%;object-fit:contain}
.viewer button{font:26px system-ui}
.viewer>button{position:absolute;top:6px;right:12px}
.controls{position:absolute;bottom:max(12px,env(safe-area-inset-bottom));width:100%;display:flex;align-items:center;justify-content:space-evenly}
${icon("header button", "M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5")}
${icon("footer summary", "M5 5l14 14M19 5 5 19")}
${icon('footer a[href^="mailto"]', "M10 5 3 12l7 7v-5q7-1 11 5-1-11-11-10Z")}
${icon("footer a[target]", "M2 12Q12 -4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0")}
${icon("button[value=approve]", "M3 12l6 6L21 6")}
`;

function isList(t: Token): t is Tokens.List {
  return t.type === "list" && Array.isArray(t.items);
}

function markdown(h: Html.H<never>, source: string) {
  function inline(t: Token) {
    switch (t.type) {
      case "strong":
        return h.strong(String(t.text));
      case "em":
        return h.em(String(t.text));
      case "codespan":
        return h.code(String(t.text));
      case "text":
        return String(t.text);
      default:
        return t.raw;
    }
  }
  return marked.lexer(source).map((t) => {
    if (isList(t)) {
      const items = t.items.map((i) => h.li(...marked.Lexer.lexInline(i.text).map(inline)));
      return t.ordered ? h.ol(...items) : h.ul(...items);
    }
    switch (t.type) {
      case "heading":
        return h.h2(String(t.text));
      case "paragraph":
        return h.p(...(t.tokens ?? []).map(inline));
      case "space":
        return "";
      default:
        return h.p(t.raw);
    }
  });
}

function comparison(h: Html.H<never>, id: string) {
  function shot(side: string, label: string) {
    const url = "/" + side + "?id=" + encodeURIComponent(id);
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
  return h.form
    .attr("method", "post")
    .children(
      h.input.attr("type", "hidden").attr("name", "head").value(head),
      h.button.attr("type", "submit").attr("name", "choice").attr("value", choice).children(label),
    );
}

function view(h: Html.H<never>, state: State) {
  const logout = h.form
    .attr("action", "/logout")
    .attr("method", "post")
    .children(h.button("Wyloguj się"));
  const header = h.header("iramako", logout);
  if ("signedIn" in state)
    return h.main(
      header,
      h.h1("Zalogowano"),
      h.p("Otwórz link z wiadomości od Poppy, aby zobaczyć zmiany."),
    );
  if ("rejected" in state)
    return h.main(header, h.h1("Propozycja odrzucona"), h.p("Strona pozostaje bez zmian."));
  if ("error" in state)
    return h.main(
      header,
      h.h1("Nie udało się sprawdzić stanu zmian"),
      h.p("Otwórz najnowszą wiadomość od Poppy lub spróbuj ponownie."),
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
    return h.main(header, title, h.p("Poppy sprawdza zmiany. Gdy będą gotowe, dostaniesz e-mail."));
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
    state.id ? comparison(h, state.id) : "",
    state.report?.trim()
      ? h.details(h.summary("Szczegóły"), h.article(...markdown(h, state.report)))
      : "",
    h.footer(
      h.details(
        h.summary("Odrzuć"),
        h.aside(
          h.p("Zamknąć propozycję „", subject, "” bez publikacji?"),
          decision(h, state.head, "reject", "Tak, odrzuć"),
        ),
      ),
      h.a.attr("href", mailto).attr("aria-label", "Odpisz na wiadomość").children("Odpisz"),
      h.a
        .attr("href", preview.href)
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .children("Podgląd"),
      decision(h, state.head, "approve", "Opublikuj"),
    ),
  );
}

export async function renderReview(state: State) {
  const App = Html.component({
    name: "Review",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => view(h, state),
  });
  const { html } = await Effect.runPromise(
    HtmlServer.renderToHtml(App, {}).pipe(Effect.provideService(HtmlServer.Static, true)),
  );
  return new Response(
    `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Poppy · Iramako</title><style>${css}</style></head><body>${html}${"id" in state && state.id ? '<script defer src="/gallery.js"></script>' : ""}</body></html>`,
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
