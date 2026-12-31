import { Link as MuiLink, Stack, Typography } from '@mui/material'
import Header from '@sage-bionetworks/synapse-portal-framework/components/Header'
import { SectionLayout } from '@sage-bionetworks/synapse-portal-framework/components/SectionLayout'
import { mergeMeta } from '@sage-bionetworks/synapse-portal-framework/utils/mergeMeta'
import { Link, type MetaArgs, type MetaDescriptor } from 'react-router'
import { BarChart } from '@/components/BarChart'
import { BarChartPlaceholder } from '@/components/BarChartPlaceholder'
import { LiveQuery } from '@/components/LiveQuery'
import { SignedIn } from '@/components/SignedIn'
import { SourceTiles, SourceTilesPlaceholder } from '@/components/SourceTiles'
import { getUseCasePath } from '@/config/routeConstants'
import {
  ENTITY_KINDS,
  toCohortCounts,
  toEntityCounts,
  toSourceSummaries,
} from '@/home/homeData'
import {
  DATA_SOURCES_QUERY,
  PORTAL_INVENTORY_QUERY,
  SHARED_ASSAYS_QUERY,
} from '@/useCases/queries'
import { USE_CASES } from '@/useCases/useCases'

export function meta(args: MetaArgs): MetaDescriptor[] {
  return mergeMeta(args, [
    { title: import.meta.env.VITE_PORTAL_NAME },
    { name: 'description', content: import.meta.env.VITE_PORTAL_DESCRIPTION },
  ])
}

function GraphOverview({ accessToken }: { accessToken: string }) {
  return (
    <Stack spacing={4}>
      <LiveQuery
        query={DATA_SOURCES_QUERY}
        accessToken={accessToken}
        select={toSourceSummaries}
        loadingMessage="Counting the facts in each source…"
        placeholder={<SourceTilesPlaceholder />}
      >
        {sources => <SourceTiles sources={sources} />}
      </LiveQuery>
      <Stack component="section" aria-labelledby="entity-kinds" spacing={1}>
        <Typography variant="headline3" component="h3" id="entity-kinds">
          What each portal contributes
        </Typography>
        <Typography variant="body1">
          The portals describe their data with the same Biolink vocabulary, so
          the same kinds of entities can be counted across portals.
        </Typography>
        <LiveQuery
          query={PORTAL_INVENTORY_QUERY}
          accessToken={accessToken}
          select={toEntityCounts}
          loadingMessage="Counting each portal's datasets, studies, publications, individuals and samples…"
          placeholder={<BarChartPlaceholder categories={ENTITY_KINDS} />}
        >
          {counts => (
            <BarChart
              counts={counts}
              stacked
              categoryLabel="Kind"
              unit="entities"
            />
          )}
        </LiveQuery>
      </Stack>
      <Stack component="section" aria-labelledby="cohort-sizes" spacing={1}>
        <Typography variant="headline3" component="h3" id="cohort-sizes">
          Cohort sizes across the ALS and NF portals
        </Typography>
        <Typography variant="body1">
          People with data for each assay that both portals record. Counts
          include human files only, and a count of zero can mean that the files
          lack a person identifier.
        </Typography>
        <LiveQuery
          query={SHARED_ASSAYS_QUERY}
          accessToken={accessToken}
          select={toCohortCounts}
          loadingMessage="Counting the people behind each assay the ALS and NF portals share…"
          placeholder={<BarChartPlaceholder barsPerCategory={2} />}
        >
          {counts => (
            <BarChart counts={counts} categoryLabel="Assay" unit="people" />
          )}
        </LiveQuery>
      </Stack>
    </Stack>
  )
}

export default function HomePage() {
  return (
    <>
      <Header />
      <SectionLayout
        title="What's in the graph"
        subtitle="Live counts from the latest snapshot of each source."
      >
        <SignedIn>
          {accessToken => <GraphOverview accessToken={accessToken} />}
        </SignedIn>
      </SectionLayout>
      <SectionLayout
        title="Query examples"
        subtitle="Each example shows a question, the SPARQL query that answers it, and its live result. In order, they narrow from every source down to one patient."
      >
        <Stack component="ul" spacing={2}>
          {USE_CASES.map(useCase => (
            <Typography key={useCase.slug} component="li" variant="body1">
              <MuiLink component={Link} to={getUseCasePath(useCase.slug)}>
                {useCase.title}
              </MuiLink>
              {` — ${useCase.summary}`}
            </Typography>
          ))}
        </Stack>
      </SectionLayout>
    </>
  )
}
