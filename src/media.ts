import { z } from "zod";

export const captureId = z.string().regex(/^[1-6]\.(jpg|webm)$/);
export const attachment = z.strictObject({
  id: captureId,
  label: z.string().trim().min(1).max(80),
});
export type Attachment = z.infer<typeof attachment>;
export type Media = { scope: string; items: Attachment[] };

export function mediaFor(scope: string, items: Attachment[] = []) {
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw new Error("Duplicate attachment");
  return { scope, items };
}
export function contentType(id: string) {
  return id.endsWith(".webm") ? "video/webm" : "image/jpeg";
}

export async function attachments(
  media: Media | undefined,
  read: (scope: string, id: string) => Promise<ArrayBuffer | null>,
) {
  if (!media) return [];
  return Promise.all(
    media.items.map(async (item) => {
      const content = await read(media.scope, item.id);
      if (!content) throw new Error("Missing attachment");
      const name = item.label.replaceAll(/[^\p{L}\p{N} _-]/gu, "").trim();
      return {
        disposition: "attachment",
        content,
        type: contentType(item.id),
        filename: (name ? name + "-" : "") + item.id,
      } satisfies EmailAttachment;
    }),
  );
}
