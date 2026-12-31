import { Skeleton } from '@mui/material'
import type { ReactNode } from 'react'
import { ErrorBanner } from 'synapse-react-client/components/error/ErrorBanner'
import type { SparqlTable } from '@/api/sageBrainApi'
import { useSparqlQuery } from '@/api/useSparqlQuery'

type LiveQueryProps<T> = {
  query: string
  accessToken: string
  /** Turns the result into what `children` shows; pass a stable function */
  select: (table: SparqlTable) => T
  /** Roughly the height of the finished view, so the page doesn't jump when it loads */
  loadingHeight: number
  children: (data: T) => ReactNode
}

/** Runs `query` when it is shown, and shows its result once it arrives */
export function LiveQuery<T>({
  query,
  accessToken,
  select,
  loadingHeight,
  children,
}: LiveQueryProps<T>) {
  const { data, error, isLoading } = useSparqlQuery(query, accessToken, select)
  if (isLoading) {
    return <Skeleton variant="rounded" height={loadingHeight} />
  }
  if (error) {
    return <ErrorBanner error={error} />
  }
  return data === undefined ? null : children(data)
}
