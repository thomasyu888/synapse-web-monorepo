import { Card, CardContent, Grid, Skeleton, Typography } from '@mui/material'
import type { ReactNode } from 'react'
import {
  formatCompactCount,
  formatCount,
  KNOWN_SOURCE_NAMES,
  type SourceSummary,
} from '@/home/homeData'

function getCaption({ triples, release }: SourceSummary): string {
  return [
    triples === undefined ? undefined : 'facts',
    release && `released ${release}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function TileList({ children }: { children: ReactNode }) {
  return (
    <Grid container spacing={2} component="ul" sx={{ p: 0, m: 0 }}>
      {children}
    </Grid>
  )
}

type TileProps = {
  name: string
  count: ReactNode
  /** The count in full, shown on hover */
  countTitle?: string
  caption: ReactNode
}

function Tile({ name, count, countTitle, caption }: TileProps) {
  return (
    <Grid
      component="li"
      size={{ xs: 12, sm: 6, md: 'grow' }}
      sx={{ listStyle: 'none' }}
    >
      <Card variant="outlined" sx={{ height: '100%' }}>
        <CardContent>
          <Typography variant="label" component="p">
            {name}
          </Typography>
          <Typography variant="headline2" component="p" title={countTitle}>
            {count}
          </Typography>
          <Typography variant="smallText1" color="text.secondary">
            {caption}
          </Typography>
        </CardContent>
      </Card>
    </Grid>
  )
}

/** One tile per source, with how many facts (triples) it contributes and its release */
export function SourceTiles({ sources }: { sources: SourceSummary[] }) {
  return (
    <TileList>
      {sources.map(source => (
        <Tile
          key={source.name}
          name={source.name}
          count={
            source.triples === undefined
              ? 'Size not reported'
              : formatCompactCount(source.triples)
          }
          countTitle={
            source.triples === undefined
              ? undefined
              : `${formatCount(source.triples)} facts`
          }
          caption={getCaption(source)}
        />
      ))}
    </TileList>
  )
}

/** The known sources' tiles with their counts and releases blanked out, to show while they load */
export function SourceTilesPlaceholder() {
  return (
    <TileList>
      {KNOWN_SOURCE_NAMES.map(name => (
        <Tile
          key={name}
          name={name}
          count={<Skeleton width="50%" />}
          caption={<Skeleton width="80%" />}
        />
      ))}
    </TileList>
  )
}
