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
const map = displacement();
export function Lens() {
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
