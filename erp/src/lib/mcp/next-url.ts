/** Where the sign-in screen may send a person afterwards: only our own "Connect Claude / ChatGPT" screen, never another address. */
export function safeNext(next: string | null | undefined): string | null {
  return typeof next === "string" && next.startsWith("/oauth/authorize?") && !/[\r\n\\]/.test(next) ? next : null;
}
