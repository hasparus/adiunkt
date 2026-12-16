export type Decision = "approve" | "reject";
export function decision(text: string | null): Decision | undefined {
  if (!text) return;
  // Match the entire new message. Never look for keywords inside a conversation.
  const body = text
    .split(
      /\r?\n(?=>|On [^\n]+ wrote:\s*(?:\n|$)|W dniu [^\n]+ pisze:\s*(?:\n|$)|Wiadomość napisana przez [^\n]+:\s*(?:\n|$)|-{2,}\s*(?:Original Message|Wiadomość oryginalna)\s*-{2,})/i,
      1,
    )[0]
    ?.trim()
    .toLowerCase();
  if (
    /^(zatwierdzam|akceptuję|akceptuje|opublikuj|publikuj|approve|approved|publish)[.!]?$/.test(
      body ?? "",
    )
  )
    return "approve";
  if (/^(odrzucam|odrzuć|reject|rejected)[.!]?$/.test(body ?? ""))
    return "reject";
}
export function replyAddress(inbox: string, token: string) {
  const [local, domain] = inbox.split("@");
  if (!domain || !local || local.length > 15 || !/^\w{48}$/.test(token))
    throw Error("Use a shorter mailbox");
  return local + "+" + token + "@" + domain;
}
export function incoming(to: string, inbox: string) {
  if (to.toLowerCase() === inbox) return { kind: "task" } as const;
  const token = to.toLowerCase().match(/\+([a-f0-9]{48})@/)?.[1];
  if (token && replyAddress(inbox, token) === to.toLowerCase())
    return { kind: "reply", token } as const;
}
export type Ticket = {
  id: string;
  head: string;
  sender: string;
  expires: number;
};
export function validTicket(
  ticket: Ticket | undefined,
  sender: string,
  head: string,
  now: number,
) {
  return (
    !!ticket &&
    ticket.sender === sender &&
    ticket.head === head &&
    ticket.expires > now
  );
}
