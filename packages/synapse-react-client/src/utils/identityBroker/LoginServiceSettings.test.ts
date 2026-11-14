import { MOCK_BROKER_URL } from '@/mocks/msw/handlers/identityBrokerHandlers'
import { OAUTH2_PROVIDERS } from '@/utils/SynapseConstants'
import { realmWith } from '@/testutils/IdentityBrokerTestUtils'
import { OAuthIdentityProviderProviderEnum } from '@sage-bionetworks/synapse-client'
import {
  DEFAULT_IDP_HINT_PARAMETER,
  DEFAULT_IDP_HINTS,
  getLoginServiceSettings,
  getLoginServiceSettingsForRealm,
  withIdentityProviderHint,
} from './LoginServiceSettings'

const AUTHORIZATION_URL =
  'http://login.test/realms/synapse-id/protocol/openid-connect/auth?client_id=synapse-sandbox&state=s'

describe('LoginServiceSettings', () => {
  afterEach(() => {
    delete window.SRC_LOGIN_SERVICE_CONFIG
  })

  it('is off without settings on the page', () => {
    expect(getLoginServiceSettings()).toBeUndefined()
    expect(
      getLoginServiceSettingsForRealm(
        realmWith(OAuthIdentityProviderProviderEnum.SAGE_BIONETWORKS),
      ),
    ).toBeUndefined()
  })

  it("reads the page's settings, with Keycloak's hint parameter and aliases by default", () => {
    window.SRC_LOGIN_SERVICE_CONFIG = { identityBrokerUrl: MOCK_BROKER_URL }
    expect(getLoginServiceSettings()).toEqual({
      identityBrokerUrl: MOCK_BROKER_URL,
      idpHintParameter: DEFAULT_IDP_HINT_PARAMETER,
      idpHints: DEFAULT_IDP_HINTS,
    })
  })

  it('applies only to a realm whose sign-in is the login service (SAGE_BIONETWORKS)', () => {
    window.SRC_LOGIN_SERVICE_CONFIG = { identityBrokerUrl: MOCK_BROKER_URL }
    expect(
      getLoginServiceSettingsForRealm(
        realmWith(OAuthIdentityProviderProviderEnum.SAGE_BIONETWORKS),
      )?.identityBrokerUrl,
    ).toBe(MOCK_BROKER_URL)
    expect(
      getLoginServiceSettingsForRealm(
        realmWith(OAuthIdentityProviderProviderEnum.ARCUS_BIOSCIENCES),
      ),
    ).toBeUndefined()
    expect(getLoginServiceSettingsForRealm({ id: '0' })).toBeUndefined()
    expect(getLoginServiceSettingsForRealm(undefined)).toBeUndefined()
  })

  it.each(Object.entries(DEFAULT_IDP_HINTS))(
    "sends %s to the login service's provider %s",
    (provider, alias) => {
      window.SRC_LOGIN_SERVICE_CONFIG = { identityBrokerUrl: MOCK_BROKER_URL }
      const url = new URL(
        withIdentityProviderHint(
          AUTHORIZATION_URL,
          provider,
          getLoginServiceSettings()!,
        ),
      )
      expect(url.searchParams.get('kc_idp_hint')).toBe(alias)
      // The rest of the authorization request is Synapse's, unchanged.
      expect(url.searchParams.get('client_id')).toBe('synapse-sandbox')
      expect(url.searchParams.get('state')).toBe('s')
    },
  )

  it("takes Cognito's parameter and provider names when configured", () => {
    window.SRC_LOGIN_SERVICE_CONFIG = {
      identityBrokerUrl: MOCK_BROKER_URL,
      idpHintParameter: 'identity_provider',
      idpHints: { [OAUTH2_PROVIDERS.GOOGLE]: 'Google' },
    }
    const settings = getLoginServiceSettings()!
    const google = new URL(
      withIdentityProviderHint(
        AUTHORIZATION_URL,
        OAUTH2_PROVIDERS.GOOGLE,
        settings,
      ),
    )
    expect(google.searchParams.get('identity_provider')).toBe('Google')
    expect(google.searchParams.has('kc_idp_hint')).toBe(false)
    expect(settings.idpHints[OAUTH2_PROVIDERS.ORCID]).toBe('orcid')
  })

  it('leaves the URL alone for a provider the login service has no name for', () => {
    window.SRC_LOGIN_SERVICE_CONFIG = { identityBrokerUrl: MOCK_BROKER_URL }
    expect(
      withIdentityProviderHint(
        AUTHORIZATION_URL,
        OAUTH2_PROVIDERS.ARCUS,
        getLoginServiceSettings()!,
      ),
    ).toBe(AUTHORIZATION_URL)
  })
})
