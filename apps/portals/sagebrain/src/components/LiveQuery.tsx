import { Box, Stack } from '@mui/material'
import type { ReactNode } from 'react'
import { ErrorBanner } from 'synapse-react-client/components/error/ErrorBanner'
import type { SparqlTable } from '@/api/sageBrainApi'
import { useSparqlQuery } from '@/api/useSparqlQuery'
import { LoadingStatus } from './LoadingStatus'

type LiveQueryProps<T> = {
  query: string
  accessToken: string
  /** Turns the result into what `children` shows; pass a stable function */
  select: (table: SparqlTable) => T
  /** Says what the query is finding out, e.g. "Counting the facts in each source…" */
  loadingMessage: string
  /** An outline of the finished view, about as tall, so the page doesn't jump when it loads */
  placeholder: ReactNode
  children: (data: T) => ReactNode
}

/** Runs `query` when it is shown, and shows its result once it arrives */
export function LiveQuery<T>({
  query,
  accessToken,
  select,
  loadingMessage,
  placeholder,
  children,
}: LiveQueryProps<T>) {
  const { data, error, isLoading } = useSparqlQuery(query, accessToken, select)
  if (isLoading) {
    return (
      <Stack spacing={2}>
        <LoadingStatus message={loadingMessage} />
        {/* The status already tells a screen reader what is loading */}
        <Box aria-hidden>{placeholder}</Box>
      </Stack>
    )
  }
  if (error) {
    return <ErrorBanner error={error} />
  }
  return data === undefined ? null : children(data)
}
