import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  useTheme,
} from '@mui/material'
import { type ComponentProps, useId, useMemo } from 'react'
import Plot from 'synapse-react-client/components/Plot/Plot'
import { formatCount, type GroupedCounts } from '@/home/homeData'
import { ResultTable } from './ResultTable'

type PlotProps = ComponentProps<typeof Plot>

// Keeps each bar under 24px thick once Plotly takes the gaps out of a category's band
export const BAR_BAND_HEIGHT_PX = 30
export const LEGEND_AND_AXIS_HEIGHT_PX = 70
const SEGMENT_GAP_PX = 2
const PLOT_CONFIG: PlotProps['config'] = {
  displayModeBar: false,
  responsive: true,
}

type BarChartProps = {
  counts: GroupedCounts
  /**
   * Stack each category's series into one bar, labelled with its total, instead of a bar per
   * series. Suits sparse counts, where most series have nothing in most categories.
   */
  stacked?: boolean
  /** Names the categories, e.g. "Assay"; heads the categories' column in the table view */
  categoryLabel: string
  /** What the bars count, e.g. "people"; follows the value in each tooltip */
  unit: string
}

/** Horizontal bars for each category's counts, one series per colour, with the numbers in a table view */
export function BarChart({
  counts,
  stacked = false,
  categoryLabel,
  unit,
}: BarChartProps) {
  const theme = useTheme()
  const tableId = useId()
  const surfaceColor = theme.palette.background.paper

  const data = useMemo<PlotProps['data']>(
    () =>
      counts.series.map(series => ({
        type: 'bar',
        orientation: 'h',
        name: series.name,
        y: counts.categories,
        x: series.values,
        // A stacked bar is labelled with its total instead; a zero draws no bar, so no label
        text: stacked
          ? []
          : series.values.map(value => (value ? formatCount(value) : '')),
        textposition: 'outside',
        cliponaxis: false,
        customdata: series.details ?? [],
        hovertemplate: `<b>%{x:,}</b> ${unit}${series.details ? ' %{customdata}' : ''}<br>${series.name} · %{y}<extra></extra>`,
        marker: {
          color: series.color,
          // The surface colour between touching segments keeps neighbours distinct
          line: stacked
            ? { color: surfaceColor, width: SEGMENT_GAP_PX }
            : undefined,
        },
      })),
    [counts, stacked, unit, surfaceColor],
  )

  const layout = useMemo(() => {
    const gridColor = theme.palette.grey[300]
    const barsPerCategory = stacked ? 1 : counts.series.length
    const totals = counts.categories.map((_, index) =>
      counts.series.reduce((sum, series) => sum + series.values[index], 0),
    )
    const chartLayout: PlotProps['layout'] & { barcornerradius: number } = {
      height:
        counts.categories.length * barsPerCategory * BAR_BAND_HEIGHT_PX +
        LEGEND_AND_AXIS_HEIGHT_PX,
      margin: { l: 8, r: 48, t: 8, b: 32 },
      barmode: stacked ? 'stack' : 'group',
      bargap: 0.3,
      bargroupgap: 0.1,
      barcornerradius: 4,
      annotations: stacked
        ? counts.categories.map((category, index) => ({
            x: totals[index],
            y: category,
            text: formatCount(totals[index]),
            showarrow: false,
            xanchor: 'left',
            xshift: 4,
          }))
        : [],
      font: {
        family: theme.typography.fontFamily,
        color: theme.palette.text.primary,
      },
      paper_bgcolor: 'transparent',
      plot_bgcolor: 'transparent',
      legend: {
        orientation: 'h',
        x: 0,
        y: 1,
        yanchor: 'bottom',
        traceorder: 'normal',
      },
      xaxis: {
        gridcolor: gridColor,
        zeroline: true,
        zerolinecolor: gridColor,
        tickformat: '~s',
        fixedrange: true,
      },
      yaxis: {
        // Plotly draws the first category at the bottom; list them top-down instead
        autorange: 'reversed',
        automargin: true,
        ticksuffix: '  ',
        fixedrange: true,
      },
      hoverlabel: { bgcolor: surfaceColor },
    }
    return chartLayout
  }, [counts, stacked, theme, surfaceColor])

  const table = useMemo(
    () => ({
      columns: [categoryLabel, ...counts.series.map(series => series.name)],
      rows: counts.categories.map((category, index) => ({
        [categoryLabel]: category,
        ...Object.fromEntries(
          counts.series.map(series => [
            series.name,
            formatCount(series.values[index]),
          ]),
        ),
      })),
    }),
    [counts, categoryLabel],
  )

  return (
    <Box>
      <Plot
        data={data}
        layout={layout}
        config={PLOT_CONFIG}
        style={{ width: '100%' }}
        useResizeHandler
      />
      <Accordion variant="outlined" disableGutters>
        <AccordionSummary
          expandIcon={<ExpandMoreIcon />}
          id={`${tableId}-summary`}
          aria-controls={`${tableId}-details`}
        >
          Show the numbers
        </AccordionSummary>
        <AccordionDetails>
          <ResultTable table={table} />
        </AccordionDetails>
      </Accordion>
    </Box>
  )
}
