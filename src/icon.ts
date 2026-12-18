import type ViewIcon from "@hugeicons/core-free-icons/ViewIcon";
export function icon(selector: string, paths: typeof ViewIcon) {
  const svg = encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
      paths.map(([, attrs]) => '<path d="' + attrs.d + '"/>').join("") +
      "</svg>",
  );
  return (
    selector +
    '::before{content:"";width:var(--size,23px);height:var(--size,23px);background:currentColor;mask:url("data:image/svg+xml,' +
    svg +
    '") center/contain no-repeat}'
  );
}
