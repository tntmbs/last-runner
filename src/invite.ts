/** The game code in a scanned invite link (…#/join/ABCDE) or a bare code, or null when it's something else. */
export function gameCode(text: string): string | null {
  const t = text.trim(), m = /#\/join\/([a-z0-9]{5})$/i.exec(t) ?? /^([a-z0-9]{5})$/i.exec(t)
  return m ? m[1].toUpperCase() : null
}
