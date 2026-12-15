import Header from '@sage-bionetworks/synapse-portal-framework/components/Header'
import { mergeMeta } from '@sage-bionetworks/synapse-portal-framework/utils/mergeMeta'
import type { MetaArgs, MetaDescriptor } from 'react-router'

export function meta(args: MetaArgs): MetaDescriptor[] {
  return mergeMeta(args, [
    { title: import.meta.env.VITE_PORTAL_NAME },
    { name: 'description', content: import.meta.env.VITE_PORTAL_DESCRIPTION },
  ])
}

export default function HomePage() {
  return <Header />
}
