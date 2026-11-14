import {
  base64UrlEncode,
  computeCodeChallenge,
  generateCodeVerifier,
  generateState,
} from './pkce'

describe('pkce', () => {
  it('computes the S256 challenge of the RFC 7636 example', async () => {
    // RFC 7636, Appendix B
    await expect(
      computeCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    ).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('makes verifiers of 43 unreserved characters, different each time', () => {
    const verifiers = new Set(
      Array.from({ length: 20 }, () => generateCodeVerifier()),
    )
    expect(verifiers.size).toBe(20)
    verifiers.forEach(verifier => {
      expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{43}$/)
    })
  })

  it('makes a challenge that is base64url without padding', async () => {
    const challenge = await computeCodeChallenge(generateCodeVerifier())
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('base64url-encodes without +, / or =', () => {
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe('-__-')
    expect(base64UrlEncode(new Uint8Array([0xff]))).toBe('_w')
  })

  it('makes random states', () => {
    expect(generateState()).not.toBe(generateState())
  })
})
