/**
 * PKCE (RFC 7636) with the S256 method, using only the Web Crypto API.
 */

// RFC 7636 allows 43 to 128 characters; 32 random bytes encode to 43.
const CODE_VERIFIER_BYTES = 32
const STATE_BYTES = 16

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach(byte => {
    binary += String.fromCodePoint(byte)
  })
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

/** The bytes of BASE64URL text, with or without padding */
export function base64UrlDecode(text: string): Uint8Array {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, char => char.codePointAt(0) ?? 0)
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64UrlEncode(bytes)
}

export function generateCodeVerifier(): string {
  return randomBase64Url(CODE_VERIFIER_BYTES)
}

export function generateState(): string {
  return randomBase64Url(STATE_BYTES)
}

/** BASE64URL(SHA-256(UTF-8(text))) */
export async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  )
  return base64UrlEncode(new Uint8Array(digest))
}

/**
 * The S256 code challenge: BASE64URL(SHA-256(ASCII(code_verifier))).
 */
export function computeCodeChallenge(codeVerifier: string): Promise<string> {
  return sha256Base64Url(codeVerifier)
}
