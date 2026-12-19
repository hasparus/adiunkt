import type { Agent } from "./board.ts";

export const defaultAvatar = "✉️";
export function validEmoji(value: string) {
  return value.length <= 32 && new RegExp("^\\p{RGI_Emoji}$", "v").test(value);
}
export function mailbox(agent: Agent, email: string, emoji: string) {
  return { name: emoji + " " + agent, email };
}
