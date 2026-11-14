import { serveLoginTokenHandoff } from 'synapse-react-client/utils/identityBroker/LoginTokenHandoff'

// The Synapse web client this site signs people in for is the only page that may ask for their tokens.
serveLoginTokenHandoff([
  new URL(import.meta.env.VITE_SYNAPSE_PORTAL_ENDPOINT).origin,
])
