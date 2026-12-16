import { useEffect } from "react";

import { glass } from "./client/glass.ts";
function displacement() {
  const size = 112;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const pixels = context.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const x = (((i % size) + 0.5) * 2) / size - 1;
    const y = ((Math.floor(i / size) + 0.5) * 2) / size - 1;
    const edge = Math.max(0, (Math.hypot(x, y) - 0.62) / 0.38);
    const bend = Math.min(1, edge ** 2) * 126;
    pixels.data.set([128 - x * bend, 128 - y * bend, 0, 255], i * 4);
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL();
}
function fallbackMap() {
  try {
    return displacement();
  } catch {
    return null;
  }
}
const map = fallbackMap();
export function Lens() {
  useEffect(() => {
    const footer = document.querySelector("footer");
    const before = document.querySelector<HTMLImageElement>("figure button:first-of-type img");
    const after = document.querySelector<HTMLImageElement>("figure button:last-of-type img");
    const controller = new AbortController();
    const stop = () => {
      controller.abort();
    };
    if (footer && before && after && before !== after)
      void glass(footer, before, after, controller).catch(stop);
    return stop;
  }, []);
  if (!map) return null;
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
      <defs>
        <filter id="lens" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage href={map} width="100%" height="100%" preserveAspectRatio="none" result="rim" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="rim"
            scale="17"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
