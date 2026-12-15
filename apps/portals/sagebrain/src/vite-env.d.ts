/// <reference types="vite-config/portal-env" />

interface ImportMetaEnv {
  /** Sage Brain API stage URL; the job endpoints are `/query` and `/ask` under it. */
  readonly VITE_SAGEBRAIN_API_URL: string
}
