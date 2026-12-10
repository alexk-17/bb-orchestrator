type ReplyDraft<T> = { text: string; images: T[] };

export function remainingReply<T extends { key: string }>(current: ReplyDraft<T>, sent: ReplyDraft<T>): ReplyDraft<T> {
  const sentKeys = new Set(sent.images.map((image) => image.key));
  const text = current.text.startsWith(sent.text) ? current.text.slice(sent.text.length) : current.text;
  return { text, images: current.images.filter((image) => !sentKeys.has(image.key)) };
}
