/** Walk a Drizzle or pg error for a SQLSTATE code. Never returns the query text. */
export function readPgCode(err: unknown): string | undefined {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export function readErrorText(err: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && typeof current === "object" && !seen.has(current) && parts.length < 4) {
    seen.add(current);
    const message = (current as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) parts.push(message);
    current = (current as { cause?: unknown }).cause;
  }
  if (parts.length === 0 && typeof err === "string") return err;
  return parts.join(" ");
}
