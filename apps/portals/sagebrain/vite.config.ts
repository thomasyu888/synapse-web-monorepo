import portalsSsgViteConfig from '@sage-bionetworks/synapse-portal-framework/ssg/portalsSsgViteConfig'
import { mergeConfig } from 'vite'

export default mergeConfig(portalsSsgViteConfig, {
  test: {
    // Node can't import Reactodia directly, because it uses named imports from a CommonJS package
    server: { deps: { inline: ['@reactodia/workspace'] } },
  },
})
