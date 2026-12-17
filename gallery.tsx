import * as Lightbox from "@ramka/react/lightbox";
import { StrictMode, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { LiquidGlass } from "simple-liquid-glass";

type Shot = { src: string; label: string };

function Gallery({ shots }: { shots: Shot[] }) {
  return (
    <Lightbox.Root itemIds={shots.map((shot) => shot.label)}>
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
    </Lightbox.Root>
  );
}

const solid = matchMedia("(prefers-reduced-transparency: reduce), (forced-colors: active)");
function subscribe(notify: () => void) {
  solid.addEventListener("change", notify);
  return () => {
    solid.removeEventListener("change", notify);
  };
}

function GlassActions({ actions }: { actions: Element[] }) {
  const opaque = useSyncExternalStore(subscribe, () => solid.matches);
  if (opaque) return null;
  return actions.map((action) =>
    createPortal(
      <LiquidGlass
        aria-hidden="true"
        material="clear"
        backdropSelector=".proposal"
        quality="high"
        glassColor={
          action.matches("[value=approve]") ? "rgba(12,75,53,.81)" : "rgba(255,255,255,.44)"
        }
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      />,
      action,
      action.getAttribute("aria-label"),
    ),
  );
}

const figure = document.querySelector("figure");
if (figure) {
  const shots = Array.from(figure.querySelectorAll("img"), (img) => ({
    src: img.src,
    label: img.closest("a")?.textContent.trim() || img.alt,
  }));
  const actions = [...document.querySelectorAll("footer .action")];
  createRoot(figure).render(
    <StrictMode>
      <Gallery shots={shots} />
      <GlassActions actions={actions} />
    </StrictMode>,
  );
}
