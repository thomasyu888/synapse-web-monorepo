import { Box, Skeleton, Typography } from '@mui/material'
import { BAR_BAND_HEIGHT_PX, LEGEND_AND_AXIS_HEIGHT_PX } from './BarChart'

// Decorative: they only suggest a bar chart, and stand for no counts
const BAR_WIDTHS = ['55%', '35%', '80%', '65%', '45%']

type BarChartPlaceholderProps = {
  /** The chart's categories, if they are known before its counts are */
  categories?: string[]
  barsPerCategory?: number
}

/** A gray outline of a `BarChart`, about as tall as the chart, to show while its counts load */
export function BarChartPlaceholder({
  categories,
  barsPerCategory = 1,
}: BarChartPlaceholderProps) {
  const labels: (string | undefined)[] =
    categories ?? BAR_WIDTHS.map(() => undefined)
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: categories ? 'max-content 1fr' : '120px 1fr',
        gridAutoRows: barsPerCategory * BAR_BAND_HEIGHT_PX,
        columnGap: 1.5,
        alignItems: 'center',
        pb: `${LEGEND_AND_AXIS_HEIGHT_PX}px`,
      }}
    >
      {labels.map((label, index) => (
        <Box key={label ?? index} sx={{ display: 'contents' }}>
          {label ? (
            <Typography variant="smallText1" sx={{ textAlign: 'right' }}>
              {label}
            </Typography>
          ) : (
            <Skeleton variant="text" />
          )}
          <Skeleton
            variant="rounded"
            height="70%"
            width={BAR_WIDTHS[index % BAR_WIDTHS.length]}
          />
        </Box>
      ))}
    </Box>
  )
}
