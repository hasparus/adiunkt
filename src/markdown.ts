import type { Html } from "effect/ui/html";

import { marked, type Token, type Tokens } from "marked";
function isList(t: Token): t is Tokens.List {
  return t.type === "list" && Array.isArray(t.items);
}

export function markdown<M>(h: Html.H<M>, source: string) {
  function inline(t: Token) {
    switch (t.type) {
      case "strong":
        return h.strong(String(t.text));
      case "em":
        return h.em(String(t.text));
      case "codespan":
        return h.code(String(t.text));
      case "text":
        return String(t.text);
      default:
        return t.raw;
    }
  }
  return marked.lexer(source).map((t) => {
    if (isList(t)) {
      const items = t.items.map((i) => h.li(...marked.Lexer.lexInline(i.text).map(inline)));
      return t.ordered ? h.ol(...items) : h.ul(...items);
    }
    switch (t.type) {
      case "heading":
        return h.h2(String(t.text));
      case "paragraph":
        return h.p(...(t.tokens ?? []).map(inline));
      case "space":
        return "";
      default:
        return h.p(t.raw);
    }
  });
}
