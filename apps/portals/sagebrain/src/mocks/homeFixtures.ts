import type { SparqlTable } from '@/api/sageBrainApi'

const BIOLINK = 'https://w3id.org/biolink/vocab/'

/** Made-up DATA_SOURCES_QUERY rows: one source reports its size twice, one reports no size */
export const DATA_SOURCES_TABLE: SparqlTable = {
  columns: ['g', 'triples', 'version', 'built'],
  rows: [
    {
      g: 'urn:sagebrain:reactome:2026-09-22',
      triples: '1200000',
      version: '94',
    },
    { g: 'urn:sagebrain:nf:2026-09-28', triples: '27400000' },
    { g: 'urn:sagebrain:nf:2026-09-28', built: '2026-09-28T10:00:00Z' },
    { g: 'urn:sagebrain:als:latest', built: '2026-09-15T08:30:00Z' },
  ],
}

/** PORTAL_INVENTORY_QUERY rows recorded by the Sage Brain demo on 2026-09-29 */
export const PORTAL_INVENTORY_TABLE: SparqlTable = {
  columns: ['g', 'class', 'n'],
  rows: [
    { g: 'urn:sagebrain:als:2026-09-15', class: `${BIOLINK}Dataset`, n: '25' },
    {
      g: 'urn:sagebrain:cckp:2026-09-29',
      class: `${BIOLINK}Dataset`,
      n: '1130',
    },
    {
      g: 'urn:sagebrain:cckp:2026-09-29',
      class: `${BIOLINK}Publication`,
      n: '4773',
    },
    { g: 'urn:sagebrain:nf:2026-09-28', class: `${BIOLINK}Dataset`, n: '189' },
    {
      g: 'urn:sagebrain:nf:2026-09-28',
      class: `${BIOLINK}IndividualOrganism`,
      n: '4866',
    },
    {
      g: 'urn:sagebrain:nf:2026-09-28',
      class: `${BIOLINK}MaterialSample`,
      n: '8501',
    },
    {
      g: 'urn:sagebrain:nf:2026-09-28',
      class: `${BIOLINK}Publication`,
      n: '974',
    },
    { g: 'urn:sagebrain:nf:2026-09-28', class: `${BIOLINK}Study`, n: '354' },
  ],
}

/** SHARED_ASSAYS_QUERY rows recorded by the Sage Brain demo on 2026-09-29 */
export const SHARED_ASSAYS_TABLE: SparqlTable = {
  columns: ['assay', 'nfFiles', 'nfIndividuals', 'alsFiles', 'alsIndividuals'],
  rows: [
    {
      assay: 'RNA-seq',
      nfFiles: '8623',
      nfIndividuals: '1284',
      alsFiles: '3716',
      alsIndividuals: '424',
    },
    {
      assay: 'whole genome sequencing',
      nfFiles: '1902',
      nfIndividuals: '323',
      alsFiles: '2',
      alsIndividuals: '0',
    },
    {
      assay: 'ChIP-seq',
      nfFiles: '265',
      nfIndividuals: '53',
      alsFiles: '402',
      alsIndividuals: '15',
    },
    {
      assay: 'ATAC-seq',
      nfFiles: '44',
      nfIndividuals: '27',
      alsFiles: '14',
      alsIndividuals: '7',
    },
    {
      assay: 'immunoassay',
      nfFiles: '29',
      nfIndividuals: '2',
      alsFiles: '1',
      alsIndividuals: '0',
    },
  ],
}
