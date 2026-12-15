// Apps keep no server state: a bill, an invoice or a contact list travels in
// the URL fragment (never sent to a server) as base64url JSON.

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeState(value: unknown): string {
  return b64urlEncode(JSON.stringify(value));
}

export function decodeState<T>(encoded: string): T | null {
  try {
    return JSON.parse(b64urlDecode(encoded)) as T;
  } catch {
    return null;
  }
}

/** Build a share link: `${origin}${path}#${encoded}`. */
export function shareLink(path: string, value: unknown): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}${path}#${encodeState(value)}`;
}

export function readHashState<T>(): T | null {
  if (typeof window === "undefined") return null;
  const h = window.location.hash.slice(1);
  return h ? decodeState<T>(h) : null;
}
