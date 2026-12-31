import { SectionLayout } from '@sage-bionetworks/synapse-portal-framework/components/SectionLayout'
import { mergeMeta } from '@sage-bionetworks/synapse-portal-framework/utils/mergeMeta'
import {
  type MetaArgs,
  type MetaDescriptor,
  useSearchParams,
} from 'react-router'
import { AskSageBrain } from '@/components/AskSageBrain'
import { SignedIn } from '@/components/SignedIn'
import { QUESTION_SEARCH_PARAM } from '@/config/routeConstants'

export function meta(args: MetaArgs): MetaDescriptor[] {
  return mergeMeta(args, [
    { title: `Ask | ${import.meta.env.VITE_PORTAL_NAME}` },
  ])
}

export default function AskPage() {
  const [searchParams] = useSearchParams()

  return (
    <SectionLayout
      title="Ask Sage Brain"
      subtitle="Ask a question in plain language. An agent turns it into SPARQL, runs it against the knowledge graph, and explains what it found. Open the trace on an answer to see each query it ran."
    >
      <SignedIn>
        {accessToken => (
          <AskSageBrain
            accessToken={accessToken}
            initialQuestion={
              searchParams.get(QUESTION_SEARCH_PARAM) ?? undefined
            }
          />
        )}
      </SignedIn>
    </SectionLayout>
  )
}
