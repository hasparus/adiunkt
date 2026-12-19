import * as Lightbox from "@ramka/react/lightbox";
import { StrictMode, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { LiquidGlass } from "simple-liquid-glass";

import { mountAvatar } from "../client/avatar.tsx";
import { mountBoard } from "../client/kanban-01.tsx";

type Shot = { src: string; label: string };

function Gallery({ shots }: { shots: Shot[] }) {
  return (
    <Lightbox.Root itemIds={shots.map((shot) => shot.src)}>
      {shots.map(({ src, label }) => (
        <Lightbox.Trigger key={src} itemId={src} aria-label={"Powiększ: " + label}>
          <small>{label}</small>
          <img src={src} alt={label} />
        </Lightbox.Trigger>
      ))}
      <Lightbox.Portal>
        <Lightbox.Content className="viewer" aria-label="Porównanie zmian">
          <Lightbox.Slides className="slides">
            {shots.map(({ src, label }, index) => (
              <Lightbox.Slide className="slide" key={src}>
                <Lightbox.Item itemId={src} index={index} caption={label}>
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

const dark = matchMedia("(prefers-color-scheme: dark)");
const solid = matchMedia(
  "(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)",
);
function subscribe(notify: () => void) {
  dark.addEventListener("change", notify);
  solid.addEventListener("change", notify);
  return () => {
    dark.removeEventListener("change", notify);
    solid.removeEventListener("change", notify);
  };
}

function appearance() {
  if (solid.matches) return "solid";
  return dark.matches ? "dark" : "light";
}

function GlassActions({ actions }: { actions: Element[] }) {
  const scheme = useSyncExternalStore(subscribe, appearance);
  if (scheme === "solid") return null;
  const tint = scheme === "dark" ? "rgba(42,46,44,.7)" : "rgba(255,255,255,.49)";
  function reveal() {
    const footer = actions[0]?.closest("footer");
    if (!footer?.getAnimations().length) return;
    if (
      actions.every((action) =>
        action.querySelector(
          '[data-glass-strategy="webgl"], [data-glass-strategy="svg"], [data-glass-strategy="blur"]',
        ),
      )
    ) {
      footer.classList.add("ready");
    }
  }
  return actions.map((action) =>
    createPortal(
      <LiquidGlass
        aria-hidden="true"
        material="clear"
        blur={1}
        onDiagnosticsChange={reveal}
        backdropSelector=".proposal"
        backdropVersion={scheme}
        quality="high"
        glassColor={action.matches("[value=approve]") ? "rgba(8,74,54,.43)" : tint}
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      />,
      action,
      action.getAttribute("aria-label"),
    ),
  );
}

const figure = document.querySelector("figure");
if (document.querySelector("footer .action")) {
  const shots = Array.from(figure?.querySelectorAll("img") ?? [], (img) => ({
    src: img.src,
    label: img.closest("a")?.textContent.trim() || img.alt,
  }));
  const actions = [...document.querySelectorAll("footer .action")];
  const root = figure ?? document.createElement("div");
  if (!figure) document.body.append(root);
  createRoot(root).render(
    <StrictMode>
      {shots.length > 0 && <Gallery shots={shots} />}
      <GlassActions actions={actions} />
    </StrictMode>,
  );
}
async function exchange(token: string) {
  history.replaceState(null, "", location.pathname);
  const main = document.querySelector("main")!;
  main.textContent = "Otwieram zadania…";
  try {
    const response = await fetch(location.pathname, { method: "POST", body: token });
    if (response.ok) location.reload();
    else main.textContent = "Link wygasł. Otwórz nowszą wiadomość.";
  } catch {
    main.textContent = "Brak połączenia. Otwórz link ponownie.";
  }
}
if (location.pathname.startsWith("/tasks/") && location.hash) void exchange(location.hash.slice(1));
else {
  const grid = document.querySelector(".grid");
  if (grid) mountBoard(grid);
  const picker = document.querySelector<HTMLSelectElement>("#switch-agent");
  picker?.addEventListener("change", () => {
    location.assign("/tasks/" + encodeURIComponent(picker.value));
  });
  const identity = document.getElementById("identity");
  if (identity) mountAvatar(identity);
}
