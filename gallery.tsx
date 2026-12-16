import * as Lightbox from "@ramka/react/lightbox";
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, BrowserHost } from "effect/ui/html";
import { Accordion, AccordionItem } from "effect/ui/kit";
import { createRoot } from "react-dom/client";

import { Lens } from "./lens.tsx";
import { markdown } from "./markdown.ts";

const figure = document.querySelector("figure");
if (figure) {
  const shots = Array.from(figure.querySelectorAll("img"), (img) => ({
    src: img.src,
    label: img.closest("a")?.textContent.trim() || img.alt,
  }));
  createRoot(figure).render(
    <Lightbox.Root itemIds={shots.map((shot) => shot.label)}>
      <Lens />
      {shots.map(({ src, label }) => (
        <Lightbox.Trigger key={label} itemId={label} aria-label={"Powiększ: " + label}>
          <small>{label}</small>
          <img src={src} alt={label} />
        </Lightbox.Trigger>
      ))}
      <Lightbox.Portal>
        <Lightbox.Content className="viewer" aria-label="Porównanie zmian">
          <Lightbox.Slides className="slides">
            {shots.map(({ src, label }, index) => (
              <Lightbox.Slide className="slide" key={label}>
                <Lightbox.Item itemId={label} index={index} caption={label}>
                  <Lightbox.Zoom>
                    <img src={src} alt={label} />
                  </Lightbox.Zoom>
                </Lightbox.Item>
              </Lightbox.Slide>
            ))}
          </Lightbox.Slides>
          <Lightbox.Close aria-label="Zamknij">×</Lightbox.Close>
          <div className="controls">
            <Lightbox.Previous aria-label="Poprzednie">←</Lightbox.Previous>
            <Lightbox.Caption />
            <Lightbox.Next aria-label="Następne">→</Lightbox.Next>
          </div>
        </Lightbox.Content>
      </Lightbox.Portal>
    </Lightbox.Root>,
  );
}

const report = document.querySelector<HTMLElement>(".report");
const source = report?.dataset.report;
if (report && source) {
  const fields = { open: Schema.Array(Schema.String) };
  const Message = UiSchema.TaggedEnum({ Toggle: fields });
  const Details = Html.component({
    name: "Details",
    model: Schema.Struct(fields),
    message: Message,
  }).make({
    init: () => ({ open: [] }),
    update: { Toggle: (_, message) => ({ open: message.open }) },
    view: (h, model) =>
      Accordion(h, {
        props: { value: model.open },
        onEmit: { Toggled: ({ value }) => Message.Toggle({ open: value }) },
        view: (accordion) =>
          accordion.root(h.div).children(
            AccordionItem(h, {
              props: { value: "report", index: 0 },
              view: (item) =>
                item
                  .root(h.div)
                  .children(
                    item.header(h.h2).children(item.trigger(h.button).children("Szczegóły")),
                    item.panel(h.div)?.children(...markdown(h, source)),
                  ),
            }),
          ),
      }),
  });
  report.replaceChildren();
  Effect.runFork(Layer.launch(BrowserHost.mount(Details, {}, report)));
}
