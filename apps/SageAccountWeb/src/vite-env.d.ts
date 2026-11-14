/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SYNAPSE_REPO_ENDPOINT: string
  readonly VITE_SYNAPSE_PORTAL_ENDPOINT: string
  readonly VITE_TERMS_AND_CONDITIONS_TABLE_ID: string
  readonly VITE_TERMS_AND_CONDITIONS_TABLE_VERSION: string
  readonly VITE_IDENTITY_BROKER_URL: string
  readonly VITE_LOGIN_SERVICE_IDP_HINT_PARAMETER: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
