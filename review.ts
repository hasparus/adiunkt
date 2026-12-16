import { Effect, Schema } from "effect";
import { Html, HtmlServer } from "effect/ui/html";

type State =
  | {
      number: number;
      head: string;
      ready: boolean;
      preview: string | null;
      subject: string;
    }
  | { merged: true }
  | { error: true };

const css = `
*{box-sizing:border-box}body{margin:0;color:#233c32;background:#faf8f1;font:16px/1.55 system-ui}
main{width:min(100% - 44px,510px);margin:clamp(28px,8vh,80px) auto}
header,footer{display:flex;align-items:center;justify-content:space-between;font-size:14px}
header{border-bottom:1px solid #d5dacd;padding-bottom:16px;margin-bottom:36px}
strong,h1{font:normal 30px Georgia,serif;letter-spacing:-.04em}
header span{color:#98442b;font-weight:600}
h1{font-size:clamp(34px,6vw,46px);margin:12px 0 16px}
p{overflow-wrap:anywhere}small{color:#42664d;font-weight:600}
a{color:inherit;text-underline-offset:4px}
section>a,button{display:block;width:100%;text-align:center;padding:13px;border:1px solid #234635;border-radius:28px;font:600 16px system-ui;text-decoration:none;cursor:pointer}
section>a{margin-top:24px}button{background:#234635;color:white}
section>a:hover,button:hover{background:#42664d;color:white}
form{margin-top:32px;border-top:1px solid #d5dacd;padding-top:18px}
form p,footer{font-size:14px;color:#516458}footer{margin-top:32px}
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
          h.a
            .attr("href", "https://iramako.pl/")
            .children("Otwórz iramako.pl"),
        );
      return h.main(
        brand,
        h.small(
          state.ready
            ? "✓  Testy zakończone pomyślnie"
            : "Publikacja niedostępna",
        ),
        h.h1("Sprawdź zmiany"),
        h.p(state.subject || "Aktualizacja strony Iramako"),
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
                h.button.attr("type", "submit").children("Opublikuj zmiany"),
              )
          : h.p(
              "Sprawdź wyniki testów lub ",
              h.a.attr("href", "").children("odśwież stronę"),
              " za chwilę.",
            ),
        h.footer(
          h.span("Wersja " + state.head.slice(0, 8)),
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
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
