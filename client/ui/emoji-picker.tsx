"use client";

import type { ComponentProps } from "react";

import {
  type EmojiPickerListCategoryHeaderProps,
  type EmojiPickerListEmojiProps,
  type EmojiPickerListRowProps,
  EmojiPicker as EmojiPickerPrimitive,
} from "frimousse";

function EmojiPicker({ className, ...props }: ComponentProps<typeof EmojiPickerPrimitive.Root>) {
  return <EmojiPickerPrimitive.Root className={className} data-slot="emoji-picker" {...props} />;
}

function EmojiPickerSearch({
  className,
  ...props
}: ComponentProps<typeof EmojiPickerPrimitive.Search>) {
  return (
    <div className={className} data-slot="emoji-picker-search-wrapper">
      <EmojiPickerPrimitive.Search data-slot="emoji-picker-search" {...props} />
    </div>
  );
}

function EmojiPickerRow({ children, ...props }: EmojiPickerListRowProps) {
  return (
    <div {...props} data-slot="emoji-picker-row">
      {children}
    </div>
  );
}

function EmojiPickerEmoji({ emoji, className, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button type="button" {...props} className={className} data-slot="emoji-picker-emoji">
      {emoji.emoji}
    </button>
  );
}

function EmojiPickerCategoryHeader({ category, ...props }: EmojiPickerListCategoryHeaderProps) {
  return (
    <div {...props} data-slot="emoji-picker-category-header">
      {category.label}
    </div>
  );
}

function EmojiPickerContent({
  className,
  ...props
}: ComponentProps<typeof EmojiPickerPrimitive.Viewport>) {
  return (
    <EmojiPickerPrimitive.Viewport
      className={className}
      data-slot="emoji-picker-viewport"
      {...props}
    >
      <EmojiPickerPrimitive.Loading data-slot="emoji-picker-loading">
        Ładowanie…
      </EmojiPickerPrimitive.Loading>
      <EmojiPickerPrimitive.Empty data-slot="emoji-picker-empty">
        Brak wyników.
      </EmojiPickerPrimitive.Empty>
      <EmojiPickerPrimitive.List
        components={{
          Row: EmojiPickerRow,
          Emoji: EmojiPickerEmoji,
          CategoryHeader: EmojiPickerCategoryHeader,
        }}
        data-slot="emoji-picker-list"
      />
    </EmojiPickerPrimitive.Viewport>
  );
}

export { EmojiPicker, EmojiPickerSearch, EmojiPickerContent };
