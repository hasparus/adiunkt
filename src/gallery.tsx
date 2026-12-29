import * as Lightbox from "@ramka/react/lightbox";
import { StrictMode, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { LiquidGlass } from "simple-liquid-glass";

import { mountAvatar } from "../client/avatar.tsx";
import { mountBoard } from "../client/kanban-01.tsx";

function IconX() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden>
      <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconChevronLeft() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden>
      <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconChevronRight() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden>
      <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type Shot = { src: string; label: string };

function Gallery({ shots }: { shots: Shot[] }) {
  const [dimensions, setDimensions] = useState<Record<string, { width: number; height: number }>>(
    {},
  );
  const multiple = shots.length > 1;
  return (
    <Lightbox.Root
      loop={multiple}
      awaitImageDecode={false}
      scrollTriggerIntoView={[
        { type: "onOpenComplete", behavior: "instant", block: "nearest" },
        { type: "onClose", behavior: "instant", block: "nearest" },
      ]}
      itemIds={shots.map((shot) => shot.src)}
    >
      {shots.map(({ src, label }) => (
        <figure key={src}>
          <Lightbox.Trigger className="elb-trigger" itemId={src} aria-label={"Powiększ: " + label}>
            {({ imageRef }) => (
              <img
                ref={imageRef}
                src={src}
                alt={label}
                draggable={false}
                onLoad={({ currentTarget }) => {
                  const { naturalWidth: width, naturalHeight: height } = currentTarget;
                  setDimensions((current) => ({ ...current, [src]: { width, height } }));
                }}
              />
            )}
          </Lightbox.Trigger>
          <figcaption>{label}</figcaption>
        </figure>
      ))}
      <Lightbox.Portal className="elb-portal">
        <Lightbox.Backdrop className="elb-backdrop" />
        <Lightbox.Content className="elb-content" aria-label="Porównanie zmian">
          <Lightbox.Slides
            className="elb-slides"
            aria-label="Zrzuty ekranu"
            aria-roledescription="karuzela"
            preload={2}
          >
            {shots.map(({ src, label }, index) => (
              <Lightbox.Slide className="elb-slide" key={src}>
                <Lightbox.Item
                  itemId={src}
                  index={index}
                  className="elb-item"
                  aria-roledescription="slajd"
                  aria-label={`${index + 1} z ${shots.length}`}
                  caption={<span className="elb-caption-text">{label}</span>}
                >
                  <Lightbox.Media className="elb-media" {...dimensions[src]}>
                    <img
                      {...dimensions[src]}
                      src={src}
                      alt={label}
                      loading="eager"
                      draggable={false}
                    />
                  </Lightbox.Media>
                </Lightbox.Item>
              </Lightbox.Slide>
            ))}
          </Lightbox.Slides>
          <div className="elb-top elb-chrome-gesture-hide">
            {multiple ? (
              <Lightbox.Counter className="elb-counter">
                {({ current, total }) => `${current} / ${total}`}
              </Lightbox.Counter>
            ) : (
              <span />
            )}
            <Lightbox.Close className="elb-control" aria-label="Zamknij">
              <IconX />
            </Lightbox.Close>
          </div>
          {multiple && (
            <>
              <Lightbox.Previous
                className="elb-control elb-nav elb-nav-prev elb-chrome-gesture-hide"
                aria-label="Poprzednie"
              >
                <IconChevronLeft />
              </Lightbox.Previous>
              <Lightbox.Next
                className="elb-control elb-nav elb-nav-next elb-chrome-gesture-hide"
                aria-label="Następne"
              >
                <IconChevronRight />
              </Lightbox.Next>
            </>
          )}
          <div className="elb-bottom elb-chrome-gesture-hide">
            <Lightbox.Caption className="elb-caption" />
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
        iosMinBlur={1}
        borderColor="transparent"
        renderer="webgl"
        displacementScale={60}
        lensOptions={{ sheenWidth: 1, sheen: 0.15, glow: 0.02, bend: 0.32, bendWidth: 0.28 }}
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

const figure = document.querySelector(".gallery");
if (document.querySelector("footer .action")) {
  const shots = Array.from(figure?.querySelectorAll("img") ?? [], (img) => ({
    src: img.src,
    label: img.closest("figure")?.querySelector("figcaption")?.textContent.trim() || img.alt,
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
