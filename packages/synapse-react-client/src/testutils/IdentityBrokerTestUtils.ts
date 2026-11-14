import {
  answerLoginTokenHandoffRequest,
  LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES,
  LOGIN_TOKEN_HANDOFF_PATH,
} from '@/utils/identityBroker/LoginTokenHandoff'
import {
  OAuthIdentityProviderConcreteTypeEnum,
  OAuthIdentityProviderProviderEnum,
  Realm,
} from '@sage-bionetworks/synapse-client'

/** A realm that offers one identity provider, e.g. SAGE_BIONETWORKS, the login service of login-service mode */
export function realmWith(provider: OAuthIdentityProviderProviderEnum): Realm {
  return {
    id: '0',
    name: 'Synapse',
    identityProvider: [
      {
        concreteType:
          OAuthIdentityProviderConcreteTypeEnum.org_sagebionetworks_repo_model_auth_OAuthIdentityProvider,
        provider,
      },
    ],
  }
}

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

type LoginFrameAnswers = {
  /** The URL the login service's redirect would land a silent sign-in's frame on, for its authorization request */
  silent?: (authorizationRequest: URL) => string
  /**
   * Whether the sign-in site's hub frame answers (LoginTokenHandoff), from the handoffs kept in this jsdom's
   * localStorage. Default true; false stands for a sign-in site without a hub, which never answers.
   */
  handoffHub?: boolean
}

function isHubFrame(frame: HTMLIFrameElement) {
  return new URL(frame.src).pathname === LOGIN_TOKEN_HANDOFF_PATH
}

/*
 * The hub, as the page that frames it sees it: it says it is ready, and answers each message sent to its origin.
 * Messages come from the hub's origin, as a real hub's would.
 */
function serveHubIn(frame: HTMLIFrameElement, answers: boolean) {
  const hubOrigin = new URL(frame.src).origin
  const reply = (data: unknown) =>
    setTimeout(() =>
      window.dispatchEvent(
        new MessageEvent('message', { data, origin: hubOrigin }),
      ),
    )
  Object.defineProperty(frame, 'contentWindow', {
    configurable: true,
    value: {
      postMessage: (message: unknown, targetOrigin: string) => {
        const answer =
          targetOrigin === hubOrigin
            ? answerLoginTokenHandoffRequest(message)
            : undefined
        if (answer) {
          reply(answer)
        }
      },
    },
  })
  if (answers) {
    reply({ type: LOGIN_TOKEN_HANDOFF_MESSAGE_TYPES.READY })
  }
}

/**
 * jsdom does not navigate frames. This answers the hidden frames that a sign-in adds to the page: a silent sign-in's
 * frame lands at once on the URL `answers.silent` gives for its authorization request, as the login service's redirect
 * would, and the sign-in site's hub frame answers from this jsdom's localStorage.
 * @returns the frames added so far, and `restore`, to call after the test
 */
export function answerLoginFrames(answers: LoginFrameAnswers) {
  const { silent, handoffHub = true } = answers
  const frames: HTMLIFrameElement[] = []
  const appendChild = document.body.appendChild.bind(document.body)
  const spy = vi.spyOn(document.body, 'appendChild').mockImplementation(((
    node: Node,
  ) => {
    if (node instanceof HTMLIFrameElement) {
      frames.push(node)
      if (isHubFrame(node)) {
        serveHubIn(node, handoffHub)
      } else if (silent) {
        const href = silent(new URL(node.src))
        Object.defineProperty(node, 'contentWindow', {
          configurable: true,
          value: { location: { href } },
        })
        setTimeout(() => node.dispatchEvent(new Event('load')), 0)
      }
    }
    return appendChild(node)
  }) as typeof document.body.appendChild)
  return { frames, restore: () => spy.mockRestore() }
}

/**
 * Answers each hidden frame that a silent sign-in adds to the page with the URL that `answer` gives for the frame's
 * authorization request ({@link answerLoginFrames}).
 */
export function answerSilentSignIns(
  answer: (authorizationRequest: URL) => string,
) {
  return answerLoginFrames({ silent: answer })
}
