import * as Lightbox from "@ramka/react/lightbox";
import { createRoot } from "react-dom/client";

import { Lens } from "./lens.tsx";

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
