import { marked, type Tokens, type Token } from "marked";
import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";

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
  | { signedIn: true }
  | { rejected: true }
  | { merged: true }
  | { error: true };

const css = `
*{box-sizing:border-box}body{margin:0;color:#233c32;background:#faf8f1;font:16px/1.55 system-ui}
main{width:min(100% - 44px,510px);margin:clamp(18px,4vh,48px) auto}
header,footer{display:flex;align-items:center;justify-content:space-between;font-size:14px}
header{border-bottom:1px solid #d5dacd;padding-bottom:16px;margin-bottom:20px}
header strong,h1{font:normal 30px Georgia,serif;letter-spacing:-.04em}
header span{color:#98442b;font-weight:600}
h1{font-size:clamp(30px,6vw,42px);margin:12px 0 16px}
p{overflow-wrap:anywhere}small{color:#42664d;font-weight:600}
a{color:inherit;text-underline-offset:4px}
section>a,button{display:block;width:100%;text-align:center;padding:13px;border:1px solid #234635;border-radius:28px;font:600 16px system-ui;text-decoration:none;cursor:pointer}
section>a{margin-top:24px}button{background:#234635;color:white}
section>a:hover,button:hover{background:#42664d;color:white}
form{margin-top:32px;border-top:1px solid #d5dacd;padding-top:18px}
article{background:#f0efe4;padding:12px 18px;border-radius:16px;overflow-wrap:anywhere}article p,ul,ol{margin:8px 0}article h2{font:600 16px system-ui;margin:6px 0}ul,ol{padding-left:20px}
figure{margin:20px 0 0;display:grid;grid-template-columns:1fr 1fr;gap:12px}figure a{text-decoration:none;min-width:0}img{margin-top:7px;display:block;width:100%;height:auto;aspect-ratio:390/844;border:1px solid #d5dacd;border-radius:12px;background:#efece2;font:14px system-ui}figcaption{grid-column:1/-1;font-size:13px;color:#516458;overflow-wrap:anywhere}
button[value=reject],.logout{background:none;color:#78442f;border:0;margin-top:8px}.logout{padding:4px;width:auto;font-size:14px}form[action]{margin:0;padding:0;border:0}button:hover{color:white}form p,footer{font-size:14px;color:#516458}footer{margin-top:32px}
`;
export async function renderReview(state: State) {
  const App = Html.component({
    name: "Review",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => {
      const brand = h.header(h.strong("iramako"), h.span("✳  Poppy"));
      if ("signedIn" in state)
        return h.main(
          brand,
          h.h1("Zalogowano"),
          h.p("Otwórz link z wiadomości od Poppy, aby sprawdzić zmiany."),
          h.form
            .attr("action", "/logout")
            .attr("method", "post")
            .children(h.button("Wyloguj się")),
        );
      if ("rejected" in state)
        return h.main(
          brand,
          h.h1("Zmiany odrzucone"),
          h.p("Ta wersja nie zostanie opublikowana przez Poppy."),
        );
      if ("error" in state)
        return h.main(
          brand,
          h.h1("Sprawdź wersję"),
          h.p(
            "Nie udało się potwierdzić publikacji. Otwórz ponownie link z wiadomości i sprawdź stan zmian.",
          ),
        );
      if ("merged" in state)
        return h.main(
          brand,
          h.h1("Zmiany zatwierdzone"),
          h.p("Aktualizacja strony może potrwać kilka minut."),
          h.a.attr("href", "https://iramako.pl/").children("Otwórz iramako.pl"),
        );
      const inline = (t: Token) =>
        t.type === "strong"
          ? h.strong(String(t.text))
          : t.type === "em"
            ? h.em(String(t.text))
            : t.type === "codespan"
              ? h.code(String(t.text))
              : t.type === "text"
                ? String(t.text)
                : t.raw;
      const blocks = marked.lexer(state.report ?? "").map((t) => {
        switch (t.type) {
          case "heading":
            return h.h2(String(t.text));
          case "paragraph":
            return h.p(...(t as Tokens.Paragraph).tokens.map(inline));
          case "list": {
            const items = (t as Tokens.List).items.map((i) =>
              h.li(...marked.Lexer.lexInline(i.text).map(inline)),
            );
            return t.ordered ? h.ol(...items) : h.ul(...items);
          }
          default:
            return t.type === "space" ? "" : h.p(t.raw);
        }
      });
      const shot = (side: string, label: string) => {
        const url = "/" + side + "?id=" + state.id;
        return h.a
          .attr("href", url)
          .attr("target", "_blank")
          .attr("rel", "noopener")
          .children(
            h.small(label),
            h.img.attr("src", url).attr("alt", "Brak zdjęcia · " + label),
          );
      };
      return h.main(
        brand,
        h.small(
          state.ready
            ? "✓  Testy zakończone pomyślnie"
            : "Trwa weryfikacja zmian",
        ),
        h.h1(state.subject || "Sprawdź zmiany"),
        h.p(state.summary ?? "Aktualizacja strony Iramako"),
        blocks.length ? h.article(...blocks) : "",
        state.id && state.preview
          ? h.figure(
              shot("before", "Przed"),
              shot("after", "Po"),
              h.figcaption(
                "Widok mobilny · " +
                  (state.route ?? "/") +
                  " · Dotknij zdjęcia, aby je powiększyć.",
              ),
            )
          : "",
        state.preview
          ? h.section(
              h.a
                .attr("href", state.preview)
                .attr("target", "_blank")
                .attr("rel", "noopener noreferrer")
                .children("Otwórz podgląd"),
            )
          : h.p("Podgląd nie jest jeszcze dostępny."),
        state.ready && state.preview
          ? h.form
              .attr("method", "post")
              .children(
                h.input
                  .attr("type", "hidden")
                  .attr("name", "head")
                  .value(state.head),
                h.p("Po zatwierdzeniu ta wersja trafi na iramako.pl."),
                h.button
                  .attr("type", "submit")
                  .attr("name", "choice")
                  .attr("value", "approve")
                  .children("Opublikuj zmiany"),
                h.button
                  .attr("type", "submit")
                  .attr("name", "choice")
                  .attr("value", "reject")
                  .children("Odrzuć tę wersję"),
              )
          : h.p(
              "Sprawdź wyniki testów lub ",
              h.a.attr("href", "").children("odśwież stronę"),
              " za chwilę.",
            ),
        h.footer(
          h.span("Wersja " + state.head.slice(0, 8)),
          h.form
            .attr("action", "/logout")
            .attr("method", "post")
            .children(h.button.attr("class", "logout").children("Wyloguj")),
          h.a
            .attr(
              "href",
              "https://github.com/hasparus/iramako/pull/" +
                state.number +
                "/files",
            )
            .children("Lista zmian"),
        ),
      );
    },
  });
  const { html } = await Effect.runPromise(
    HtmlServer.renderToHtml(App, {}).pipe(
      Effect.provideService(HtmlServer.Static, true),
    ),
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
