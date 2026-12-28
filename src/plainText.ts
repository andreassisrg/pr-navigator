/** Drops control and text-direction characters, which could make a title read as something else. */
export function plainText(text: string): string {
  return text.replace(/[\p{Cc}\p{Bidi_Control}]+/gu, ' ');
}
