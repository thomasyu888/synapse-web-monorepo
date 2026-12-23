import { Card, CardContent, Grid, Typography } from '@mui/material'
import {
  formatCompactCount,
  formatCount,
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

/** One tile per source, with how many facts (triples) it contributes and its release */
export function SourceTiles({ sources }: { sources: SourceSummary[] }) {
  return (
    <Grid container spacing={2} component="ul" sx={{ p: 0, m: 0 }}>
      {sources.map(source => (
        <Grid
          key={source.name}
          component="li"
          size={{ xs: 12, sm: 6, md: 'grow' }}
          sx={{ listStyle: 'none' }}
        >
          <Card variant="outlined" sx={{ height: '100%' }}>
            <CardContent>
              <Typography variant="label" component="p">
                {source.name}
              </Typography>
              <Typography
                variant="headline2"
                component="p"
                title={
                  source.triples === undefined
                    ? undefined
                    : `${formatCount(source.triples)} facts`
                }
              >
                {source.triples === undefined
                  ? 'Size not reported'
                  : formatCompactCount(source.triples)}
              </Typography>
              <Typography variant="smallText1" color="text.secondary">
                {getCaption(source)}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      ))}
    </Grid>
  )
}
