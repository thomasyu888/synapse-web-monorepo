import { Box, Paper, Stack, Typography } from '@mui/material'
import {
  ConnectionsMenuTopic,
  createWorkspace,
  DefaultWorkspace,
  type TypeStyleResolver,
  useLoadedWorkspace,
  WorkspaceProvider,
} from '@reactodia/workspace'
import { blockingDefaultLayout } from '@reactodia/workspace/layout-sync'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { ErrorBanner } from 'synapse-react-client/components/error/ErrorBanner'
import {
  getSourceIri,
  SageBrainDataProvider,
} from '@/explore/SageBrainDataProvider'
import { PORTAL_COLORS } from '@/home/homeData'

const CANVAS_HEIGHT_PX = 720

const COLORS_BY_SOURCE_IRI = new Map<string, string>(
  Object.entries(PORTAL_COLORS).map(([portal, color]) => [
    getSourceIri(portal),
    color,
  ]),
)

/** Gives the map's types their portal's colour; Reactodia picks a colour for everything else */
const resolveTypeStyle: TypeStyleResolver = types => {
  // A type that several sources share has no one portal's colour
  const color =
    types.length === 1 ? COLORS_BY_SOURCE_IRI.get(types[0]) : undefined
  return color ? { color } : undefined
}

type GraphExplorerProps = {
  /** The entity to start from; without one, the explorer starts from a map of the whole graph */
  rootIri?: string
  accessToken: string
}

type QueryStats = { count: number; lastMs: number }

function getStatsCaption({ count, lastMs }: QueryStats): string {
  if (count === 0) {
    return ''
  }
  const queries = count === 1 ? '1 query' : `${count} queries`
  return `${queries} run. The last one took ${(lastMs / 1000).toFixed(1)} s.`
}

/** Explores the graph in Reactodia's workspace, from a map of its types or from one entity */
export default function GraphExplorer({
  rootIri,
  accessToken,
}: GraphExplorerProps) {
  const queryClient = useQueryClient()
  const [stats, setStats] = useState<QueryStats>({ count: 0, lastMs: 0 })
  const [step, setStep] = useState('')
  const [failure, setFailure] = useState<{ error: Error; at: number } | null>(
    null,
  )
  const workspace = useMemo(
    () =>
      createWorkspace({
        defaultLayout: blockingDefaultLayout,
        typeStyleResolver: resolveTypeStyle,
      }),
    [],
  )

  const { onMount } = useLoadedWorkspace(
    async ({ context, signal }) => {
      const { model, performLayout, getCommandBus } = context
      const dataProvider = new SageBrainDataProvider({
        queryClient,
        accessToken,
        onQuery: lastMs => {
          setStats(({ count }) => ({ count: count + 1, lastMs }))
          // Queries run in parallel: one that started before the failure doesn't mean it's over
          const startedAt = performance.now() - lastMs
          setFailure(current =>
            current && startedAt > current.at ? null : current,
          )
        },
        onError: error => setFailure({ error, at: performance.now() }),
      })
      try {
        if (rootIri) {
          await model.createNewDiagram({ dataProvider, signal })
          const root = model.createElement(rootIri)
          await model.requestData()
          await performLayout({ signal })
          signal.throwIfAborted()
          getCommandBus(ConnectionsMenuTopic).trigger('show', {
            targets: [root],
          })
          return
        }
        const types = await dataProvider.loadMap(setStep, signal)
        // The type panel reads its list when the diagram gets its provider, so the map comes first
        await model.createNewDiagram({ dataProvider, signal })
        types.forEach(type => model.createElement(type))
        await model.requestLinks()
        await performLayout({ signal })
      } finally {
        // A load that replaced this one shows its own progress
        if (!signal.aborted) {
          setStep('')
        }
      }
    },
    [queryClient, accessToken, rootIri],
  )

  return (
    <Stack spacing={1}>
      <ErrorBanner error={failure?.error} />
      <Paper variant="outlined">
        <Box sx={{ height: CANVAS_HEIGHT_PX }}>
          <WorkspaceProvider workspace={workspace} onMount={onMount}>
            {/* An open navigator covers the connections menu's buttons */}
            <DefaultWorkspace
              colorScheme="light"
              navigator={{ expanded: false }}
            />
          </WorkspaceProvider>
        </Box>
      </Paper>
      <Typography variant="smallText1" role="status">
        {step || getStatsCaption(stats)}
      </Typography>
    </Stack>
  )
}
