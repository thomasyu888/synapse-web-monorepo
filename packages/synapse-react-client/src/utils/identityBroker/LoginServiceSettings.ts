/**
 * Login-service mode: Synapse's own sign-in page, with every method going through the login service that the identity
 * broker trusts (Keycloak in the sandbox, Cognito in a stack), so each person's account lives in one place. The page
 * looks as always. The password goes from the browser to the login service's token endpoint, never to Synapse, and
 * Google, ORCID and NIH RAS are the login service's upstream identity providers.
 *
 * An app turns it on by setting `window.SRC_LOGIN_SERVICE_CONFIG` before synapse-react-client loads. It applies only
 * where the app's realm offers the SAGE_BIONETWORKS provider, which is that login service.
 */
import { hasSageBionetworksProvider } from '@/utils/functions/RealmUtils'
import { OAUTH2_PROVIDERS } from '@/utils/SynapseConstants'
import { Realm } from '@sage-bionetworks/synapse-client'

export type LoginServiceSettings = {
  /** The identity broker's base URL; its `GET /config` names the login service and its clients */
  identityBrokerUrl: string
  /**
   * The authorization request parameter that sends the user straight to one upstream identity provider: Keycloak's
   * `kc_idp_hint`, Cognito's `identity_provider`.
   */
  idpHintParameter: string
  /** The login service's name for each Synapse provider that is one of its upstream identity providers */
  idpHints: Readonly<Partial<Record<string, string>>>
}

declare global {
  interface Window {
    SRC_LOGIN_SERVICE_CONFIG?: Partial<LoginServiceSettings>
  }
}

export const DEFAULT_IDP_HINT_PARAMETER = 'kc_idp_hint'

/** Keycloak's aliases of the upstream identity providers (`identity/keycloak/realm-synapse-id.json` in the sandbox) */
export const DEFAULT_IDP_HINTS: LoginServiceSettings['idpHints'] = {
  [OAUTH2_PROVIDERS.GOOGLE]: 'google',
  [OAUTH2_PROVIDERS.ORCID]: 'orcid',
  [OAUTH2_PROVIDERS.NIH_RESEARCHER_AUTH_SERVICE]: 'ras',
}

/**
 * The page's login-service settings, from `window.SRC_LOGIN_SERVICE_CONFIG`, or undefined when the page has none.
 */
export function getLoginServiceSettings(): LoginServiceSettings | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }
  const config = window.SRC_LOGIN_SERVICE_CONFIG
  if (!config?.identityBrokerUrl) {
    return undefined
  }
  return {
    identityBrokerUrl: config.identityBrokerUrl,
    // An empty parameter name, as a build without one sets, means the default.
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing
    idpHintParameter: config.idpHintParameter || DEFAULT_IDP_HINT_PARAMETER,
    idpHints: { ...DEFAULT_IDP_HINTS, ...config.idpHints },
  }
}

/**
 * The login-service settings when Synapse's sign-in for this realm goes through the login service: the page has
 * settings, and the realm offers the SAGE_BIONETWORKS provider. Otherwise undefined, and the sign-in is Synapse's own.
 */
export function getLoginServiceSettingsForRealm(
  realm: Realm | undefined,
): LoginServiceSettings | undefined {
  return hasSageBionetworksProvider(realm)
    ? getLoginServiceSettings()
    : undefined
}

/**
 * Adds the login service's hint for `provider` to its authorization URL, so that it sends the user straight to that
 * upstream identity provider. A provider it has no hint for leaves the URL as it is.
 */
export function withIdentityProviderHint(
  authorizationUrl: string,
  provider: string,
  settings: LoginServiceSettings,
): string {
  const hint = settings.idpHints[provider]
  if (!hint) {
    return authorizationUrl
  }
  const url = new URL(authorizationUrl)
  url.searchParams.set(settings.idpHintParameter, hint)
  return url.toString()
}
