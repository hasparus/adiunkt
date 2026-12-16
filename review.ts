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

const css = `
* { box-sizing: border-box }
body { margin: 0; color: #242820; background: #fff; font: 16px/1.5 system-ui, sans-serif }
main { width: min(100% - 40px, 460px); margin: clamp(24px, 5vh, 60px) auto; overflow-wrap: anywhere }
h1 { margin: 0; font: 500 24px/1.2 system-ui; letter-spacing: -.035em; text-wrap: balance }
h2 { font-size: 16px }
p { margin: 8px 0; text-wrap: pretty }
a { color: inherit; text-underline-offset: 3px; text-decoration-thickness: 1px }
figure { margin: 20px 0 0; display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px }
figure a { text-decoration: none; color: #62675e }
img { display: block; width: 100%; aspect-ratio: 390/844; margin-top: 4px }
nav, section, footer { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; column-gap: 12px; font-size: 14px }
nav { margin-bottom: 12px }
nav a, section a, summary, button { display: inline-block; cursor: pointer; padding: 12px 0; font: inherit }
summary { text-decoration: underline; text-underline-offset: 3px }
details[open] { width: 100% }
button { border: 0; color: inherit; background: transparent }
button[value] { padding: 12px 18px; border-radius: 6px; background: #233c32; color: white; font-weight: 500 }
button[value=reject] { background: #873518 }
footer { color: #676b63; margin-top: 18px; font-size: 13px }
footer summary { text-decoration: none }
footer details[open] { color: #242820; font-size: 16px }
:focus-visible { outline: 2px solid #ad522d; outline-offset: 3px }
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
  const footer = h.footer(logout);
  if ("signedIn" in state)
    return h.main(
      h.h1("Zalogowano"),
      h.p("Otwórz link z wiadomości od Poppy, aby zobaczyć zmiany."),
      footer,
    );
  if ("rejected" in state)
    return h.main(h.h1("Propozycja odrzucona"), h.p("Strona pozostaje bez zmian."), footer);
  if ("error" in state)
    return h.main(
      h.h1("Nie udało się sprawdzić stanu zmian"),
      h.p("Otwórz najnowszą wiadomość od Poppy lub spróbuj ponownie."),
      h.section(h.a.attr("href", "").children("Sprawdź ponownie")),
      footer,
    );
  if ("merged" in state)
    return h.main(
      h.h1("Zmiany zatwierdzone"),
      h.p("Aktualizacja strony może potrwać kilka minut."),
      footer,
    );
  const subject = state.subject.trim() || "Zmiany na stronie";
  const title = h.h1(subject);
  if ("working" in state && state.problem)
    return h.main(title, h.p("Publikacja wstrzymana"), h.p(state.problem));
  if ("working" in state || !state.ready || !state.preview)
    return h.main(title, h.p("Poppy sprawdza zmiany. Gdy będą gotowe, dostaniesz e-mail."));
  const preview = new URL(state.preview);
  if (state.route) preview.pathname = state.route;
  const mailto =
    "mailto:" +
    state.replyTo +
    "?subject=" +
    encodeURIComponent("Re: " + subject.replaceAll(/[\r\n]/g, " "));
  return h.main(
    title,
    state.summary ? h.p(state.summary) : "",
    state.id ? comparison(h, state.id) : "",
    h.nav(
      h.a
        .attr("href", preview.href)
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .children("Podgląd strony"),
      state.report?.trim()
        ? h.details(h.summary("Szczegóły"), h.article(...markdown(h, state.report)))
        : "",
    ),
    h.section(
      decision(h, state.head, "approve", "Opublikuj"),
      h.a.attr("href", mailto).children("Odpisz na wiadomość"),
    ),
    h.footer(
      h.details(
        h.summary("Odrzuć"),
        h.p("Zamknąć propozycję „", subject, "” bez publikacji?"),
        decision(h, state.head, "reject", "Tak, odrzuć"),
      ),
      logout,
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
    `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Poppy · Iramako</title><style>${css}</style></head><body>${html}</body></html>`,
    {
      status: "error" in state ? 409 : 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
