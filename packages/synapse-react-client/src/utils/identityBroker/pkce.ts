/**
 * PKCE (RFC 7636) with the S256 method, using only the Web Crypto API.
 */

// RFC 7636 allows 43 to 128 characters; 32 random bytes encode to 43.
const CODE_VERIFIER_BYTES = 32
const STATE_BYTES = 16

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach(byte => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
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

/**
 * The S256 code challenge: BASE64URL(SHA-256(ASCII(code_verifier))).
 */
export async function computeCodeChallenge(
  codeVerifier: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier),
  )
  return base64UrlEncode(new Uint8Array(digest))
}
