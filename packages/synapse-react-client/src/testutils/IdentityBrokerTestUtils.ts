/**
 * The redirect a login service answers an authorization request with: back to its `redirect_uri` with its `state`,
 * and a code, or an error such as `login_required` (for `prompt=none` when the user has no session there).
 */
export function loginServiceAnswer(
  authorizationRequest: URL,
  result: { code: string } | { error: string },
): string {
  const answer = new URL(authorizationRequest.searchParams.get('redirect_uri')!)
  if ('code' in result) {
    answer.searchParams.set('code', result.code)
  } else {
    answer.searchParams.set('error', result.error)
  }
  answer.searchParams.set(
    'state',
    authorizationRequest.searchParams.get('state')!,
  )
  return answer.toString()
}

/**
 * jsdom does not navigate frames. This makes each hidden frame that a silent sign-in adds to the page land at once
 * on the URL that `answer` gives for the frame's authorization request, as the login service's redirect would.
 * @returns the frames added so far, and `restore`, to call after the test
 */
export function answerSilentSignIns(
  answer: (authorizationRequest: URL) => string,
) {
  const frames: HTMLIFrameElement[] = []
  const appendChild = document.body.appendChild.bind(document.body)
  const spy = vi.spyOn(document.body, 'appendChild').mockImplementation(((
    node: Node,
  ) => {
    if (node instanceof HTMLIFrameElement) {
      frames.push(node)
      const href = answer(new URL(node.src))
      Object.defineProperty(node, 'contentWindow', {
        configurable: true,
        value: { location: { href } },
      })
      setTimeout(() => node.dispatchEvent(new Event('load')), 0)
    }
    return appendChild(node)
  }) as typeof document.body.appendChild)
  return { frames, restore: () => spy.mockRestore() }
}
