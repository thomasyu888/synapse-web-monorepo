import { SectionLayout } from '@sage-bionetworks/synapse-portal-framework/components/SectionLayout'
import { mergeMeta } from '@sage-bionetworks/synapse-portal-framework/utils/mergeMeta'
import {
  type MetaArgs,
  type MetaDescriptor,
  useSearchParams,
} from 'react-router'
import { SignInPrompt } from 'synapse-react-client/components/error/ErrorBanner'
import { SynapseSpinner } from 'synapse-react-client/components/LoadingScreen/LoadingScreen'
import { useApplicationSessionContext } from 'synapse-react-client/utils/AppUtils/session/ApplicationSessionContext'
import { useSynapseContext } from 'synapse-react-client/utils/context/index'
import { AskSageBrain } from '@/components/AskSageBrain'

/** Pre-fills the question, e.g. from a use case's "Ask your own" link */
export const QUESTION_SEARCH_PARAM = 'q'

export function meta(args: MetaArgs): MetaDescriptor[] {
  return mergeMeta(args, [
    { title: `Ask | ${import.meta.env.VITE_PORTAL_NAME}` },
  ])
}

function AskPageContent() {
  const { hasInitializedSession } = useApplicationSessionContext()
  // Anonymous visitors also have an access token, so check that the user is signed in
  const { accessToken, isAuthenticated } = useSynapseContext()
  const [searchParams] = useSearchParams()

  if (!hasInitializedSession) {
    return <SynapseSpinner />
  }
  if (!isAuthenticated || !accessToken) {
    return <SignInPrompt />
  }
  return (
    <AskSageBrain
      accessToken={accessToken}
      initialQuestion={searchParams.get(QUESTION_SEARCH_PARAM) ?? undefined}
    />
  )
}

export default function AskPage() {
  return (
    <SectionLayout
      title="Ask Sage Brain"
      subtitle="Ask a question in plain language. An agent turns it into SPARQL, runs it against the knowledge graph, and explains what it found. Open the trace on an answer to see each query it ran."
    >
      <AskPageContent />
    </SectionLayout>
  )
}
