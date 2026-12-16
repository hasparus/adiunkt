import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";
import { marked, type Token, type Tokens } from "marked";

type State =
  | {
      number: number;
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
body { margin: 0; color: #233c32; background: #faf8f1; font: 16px/1.5 system-ui, sans-serif }
main { width: min(100% - 40px, 580px); margin: clamp(16px,2.5vh,48px) auto; overflow-wrap: anywhere }
header, footer, figcaption { display: flex; gap: 12px; align-items: center; justify-content: space-between; font-size: 14px }
header { border-bottom: 1px solid #d5dacd; padding-bottom: 16px; margin-bottom: 24px }
header strong, h1 { font: normal 30px Georgia, serif; letter-spacing: -.04em }
header span { color: #98442b; font-weight: 600 }
header span:before { content: "✳︎"; margin-right: 6px }
h1 { font-size: clamp(32px, 7vw, 46px); text-wrap: balance; margin: 6px 0 12px }
p { margin: 10px 0; text-wrap: pretty }
small { color: #42664d; font-weight: 600; font-size: 14px }
a { color: inherit; text-underline-offset: 4px }
:is(button, section>a, summary) { cursor: pointer; min-height: 46px; font: 600 16px/1.35 system-ui }
button, section>a { display: block; width: 100%; padding: 14px; text-align: center; text-decoration: none; border: 1px solid #234635; border-radius: 30px }
button { color: white; background: #234635 }
section { margin: 20px 0 10px }
figure { margin: 10px 0 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px }
figure a { text-decoration: none }
img { display: block; margin-top: 6px; width: 100%; aspect-ratio: 390/844; background: #efede2; border: 1px solid #d5dacd; border-radius: 12px; font-size: 14px }
figcaption { grid-column: 1/-1; color: #516458 }
details[open] { background: #eeeee3; padding: 14px 18px; border-radius: 14px; margin-top: 18px }
article > :first-child { margin-top: 0 }
article > :last-child { margin-bottom: 0 }
h2 { font: 650 16px system-ui; margin: 14px 0 8px }
ul,ol { padding-left: 1.2em; margin: 8px 0 }
li+li { margin-top: 5px }
li::marker { color: #934a31 }
aside { color: #42584a; font-size: 15px; margin: 18px 0 }
summary { color: #684636; padding: 12px 0; font-size: 14px; font-weight: 500 }
main > details summary { color: #234635; font-size: 16px; font-weight: 600 }
button[value=reject] { background: transparent; color: #863716; border-color: #863716 }
footer { margin-top: 20px; border-top: 1px solid #d5dacd; color: #516458 }
footer button { background: none; color: inherit; width: auto; font-size: 14px; border: none; padding: 6px; font-weight: 500 }
section>a:hover, button[value=approve]:hover { background: #385b46; color: white }
button[value=reject]:hover { background: #863716; color: white }
:focus-visible { outline: 3px solid #ad522d; outline-offset: 3px }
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
  return h.figure(
    shot("before", "Przed zmianami"),
    shot("after", "Po zmianach"),
    h.figcaption("Dotknij zdjęcia, żeby je powiększyć."),
  );
}

function choice(h: Html.H<never>, head: string, subject: string) {
  return h.form
    .attr("method", "post")
    .children(
      h.input.attr("type", "hidden").attr("name", "head").value(head),
      h.button
        .attr("type", "submit")
        .attr("name", "choice")
        .attr("value", "approve")
        .children("Opublikuj na iramako.pl"),
      h.aside("Chcesz coś poprawić? Odpowiedz na wiadomość od Poppy i opisz zmianę."),
      h.details(
        h.summary("Zrezygnuj z tych zmian"),
        h.p("Poppy zamknie propozycję „", subject, "”. Strona pozostanie bez zmian."),
        h.button
          .attr("type", "submit")
          .attr("name", "choice")
          .attr("value", "reject")
          .children("Odrzuć propozycję"),
      ),
    );
}

function view(h: Html.H<never>, state: State) {
  const brand = h.header(h.strong("iramako"), h.span("Poppy"));
  const footer = h.footer(
    h.a.attr("href", "https://iramako.pl/").children("iramako.pl"),
    h.form.attr("action", "/logout").attr("method", "post").children(h.button("Wyloguj się")),
  );
  if ("signedIn" in state)
    return h.main(
      brand,
      h.h1("Zalogowano"),
      h.p("Otwórz link z wiadomości od Poppy, aby zobaczyć zmiany."),
      footer,
    );
  if ("rejected" in state)
    return h.main(brand, h.h1("Propozycja odrzucona"), h.p("Strona pozostaje bez zmian."), footer);
  if ("error" in state)
    return h.main(
      brand,
      h.h1("Nie udało się sprawdzić stanu zmian"),
      h.p("Otwórz najnowszą wiadomość od Poppy lub spróbuj ponownie."),
      h.section(h.a.attr("href", "").children("Sprawdź ponownie")),
      footer,
    );
  if ("merged" in state)
    return h.main(
      brand,
      h.h1("Zmiany zatwierdzone"),
      h.p("Aktualizacja strony może potrwać kilka minut."),
      footer,
    );
  const subject = state.subject.trim() || "Zmiany na stronie";
  const title = h.h1(subject);
  if ("working" in state && state.problem)
    return h.main(brand, title, h.p("Publikacja wstrzymana"), h.p(state.problem));
  if ("working" in state || !state.ready || !state.preview)
    return h.main(brand, title, h.p("Poppy sprawdza zmiany. Gdy będą gotowe, dostaniesz e-mail."));
  const preview = new URL(state.preview);
  if (state.route) preview.pathname = state.route;
  return h.main(
    brand,
    title,
    state.summary ? h.p(state.summary) : "",
    state.report?.trim()
      ? h.details(h.summary("Szczegóły zmian"), h.article(...markdown(h, state.report)))
      : "",
    state.id ? comparison(h, state.id) : "",
    h.section(
      h.a
        .attr("href", preview.href)
        .attr("target", "_blank")
        .attr("rel", "noopener noreferrer")
        .children("Zobacz podgląd strony"),
    ),
    choice(h, state.head, subject),
    footer,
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
