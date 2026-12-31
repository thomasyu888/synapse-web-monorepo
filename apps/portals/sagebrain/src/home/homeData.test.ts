import { describe, expect, it } from 'vitest'
import {
  DATA_SOURCES_TABLE,
  PORTAL_INVENTORY_TABLE,
  SHARED_ASSAYS_TABLE,
} from '@/mocks/homeFixtures'
import {
  formatCompactCount,
  PORTAL_COLORS,
  toCohortCounts,
  toEntityCounts,
  toSourceSummaries,
} from './homeData'

describe('toSourceSummaries', () => {
  it('summarises each source once, portals first, with its size and release', () => {
    expect(toSourceSummaries(DATA_SOURCES_TABLE)).toEqual([
      { name: 'NF Data Portal', triples: 27_400_000, release: '2026-09-28' },
      // A snapshot tag that isn't a date leaves the build time as the release
      {
        name: 'ALS Knowledge Portal',
        triples: undefined,
        release: '2026-09-15',
      },
      { name: 'Reactome', triples: 1_200_000, release: '94' },
    ])
  })

  it('names a source it does not know by its key, after the known sources', () => {
    const summaries = toSourceSummaries({
      columns: ['g', 'triples'],
      rows: [
        { g: 'urn:sagebrain:newportal:2026-12-01', triples: '10' },
        { g: 'urn:sagebrain:opentargets:2026-09-24', triples: '20' },
      ],
    })

    expect(summaries.map(summary => summary.name)).toEqual([
      'Open Targets',
      'newportal',
    ])
  })
})

describe('toEntityCounts', () => {
  it('counts every kind for every portal, with 0 where a portal has none', () => {
    expect(toEntityCounts(PORTAL_INVENTORY_TABLE)).toEqual({
      categories: [
        'Datasets',
        'Studies',
        'Publications',
        'Individuals',
        'Samples',
      ],
      series: [
        {
          name: 'NF',
          color: PORTAL_COLORS.nf,
          values: [189, 354, 974, 4866, 8501],
        },
        { name: 'ALS', color: PORTAL_COLORS.als, values: [25, 0, 0, 0, 0] },
        {
          name: 'CCKP',
          color: PORTAL_COLORS.cckp,
          values: [1130, 0, 4773, 0, 0],
        },
      ],
    })
  })
})

describe('toCohortCounts', () => {
  it('lists the assays by cohort size, with each portal’s people and files', () => {
    const { categories, series } = toCohortCounts(SHARED_ASSAYS_TABLE)

    expect(categories).toEqual([
      'RNA-seq',
      'whole genome sequencing',
      'ChIP-seq',
      'ATAC-seq',
      'immunoassay',
    ])
    expect(series.map(({ name, values }) => ({ name, values }))).toEqual([
      { name: 'NF', values: [1284, 323, 53, 27, 2] },
      { name: 'ALS', values: [424, 0, 15, 7, 0] },
    ])
    expect(series[0].details?.[0]).toBe('from 8,623 files')
  })

  it('orders by both portals’ people together', () => {
    const { categories } = toCohortCounts({
      columns: SHARED_ASSAYS_TABLE.columns,
      rows: [
        { assay: 'small', nfIndividuals: '5', alsIndividuals: '5' },
        { assay: 'large', nfIndividuals: '1', alsIndividuals: '20' },
      ],
    })

    expect(categories).toEqual(['large', 'small'])
  })
})

describe('formatCompactCount', () => {
  it('shortens large counts', () => {
    expect(formatCompactCount(27_400_000)).toBe('27.4M')
    expect(formatCompactCount(1284)).toBe('1.3K')
  })
})
