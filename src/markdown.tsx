import { marked, type Token, type Tokens } from "marked";

function isList(t: Token): t is Tokens.List {
  return t.type === "list" && Array.isArray(t.items);
}

function inline(t: Token, index: number) {
  const key = t.raw + index;
  switch (t.type) {
    case "strong":
      return <strong key={key}>{String(t.text)}</strong>;
    case "em":
      return <em key={key}>{String(t.text)}</em>;
    case "codespan":
      return <code key={key}>{String(t.text)}</code>;
    case "text":
      return String(t.text);
    default:
      return t.raw;
  }
}

export function Markdown({ source }: { source: string }) {
  return marked.lexer(source).map((t, index) => {
    const key = t.raw + index;
    if (isList(t)) {
      const List = t.ordered ? "ol" : "ul";
      return (
        <List key={key}>
          {t.items.map((item, i) => (
            <li key={item.raw + i}>{marked.Lexer.lexInline(item.text).map(inline)}</li>
          ))}
        </List>
      );
    }
    switch (t.type) {
      case "heading":
        return <h2 key={key}>{String(t.text)}</h2>;
      case "paragraph":
        return <p key={key}>{t.tokens?.map(inline)}</p>;
      case "space":
        return null;
      default:
        return <p key={key}>{t.raw}</p>;
    }
  });
}
