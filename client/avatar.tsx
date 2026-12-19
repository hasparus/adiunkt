import { useState } from "react";
import { createRoot } from "react-dom/client";

import { EmojiPicker, EmojiPickerSearch, EmojiPickerContent } from "./ui/emoji-picker.tsx";

function Avatar({
  agent,
  initial,
  multiple,
}: {
  agent: string;
  initial: string;
  multiple: boolean;
}) {
  const [emoji, setEmoji] = useState(initial);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  async function choose(next: string) {
    if (message === "Zapisuję…") return;
    setMessage("Zapisuję…");
    try {
      const response = await fetch("/avatar/" + agent, { method: "POST", body: next });
      if (!response.ok) throw new Error("Save refused");
      setEmoji(next);
      setMessage("");
      document.getElementById("picker")?.hidePopover();
    } catch {
      setMessage("Nie udało się zapisać emoji.");
    }
  }
  return (
    <>
      <button type="button" popoverTarget="picker" title="Zmień emoji">
        {emoji} {multiple ? null : agent}
      </button>
      <div
        popover="auto"
        id="picker"
        onToggle={(event) => {
          setOpen(event.newState === "open");
        }}
      >
        {open && (
          <EmojiPicker
            locale="pl"
            columns={8}
            emojibaseUrl="https://cdn.jsdelivr.net/npm/emojibase-data@18.0.0"
            onEmojiSelect={(item) => void choose(item.emoji)}
          >
            <EmojiPickerSearch aria-label="Szukaj emoji" placeholder="Szukaj emoji" />
            <EmojiPickerContent />
          </EmojiPicker>
        )}
        <output>{message}</output>
      </div>
    </>
  );
}
export function mountAvatar(node: HTMLElement) {
  const { agent, emoji } = node.dataset;
  if (agent && emoji)
    createRoot(node).render(
      <Avatar agent={agent} initial={emoji} multiple={node.dataset.multiple === "yes"} />,
    );
}
