import {
  CLINICAL_STAGE_QUERY,
  DATA_SOURCES_QUERY,
  DRUG_SCREENING_QUERY,
  EXAMPLE_INDIVIDUAL_ID,
  PATIENT_GENOTYPE_QUERY,
  PORTAL_INVENTORY_QUERY,
  RNASEQ_DATASETS_QUERY,
  SHARED_ASSAYS_QUERY,
  TARGETS_AND_PATHWAYS_QUERY,
  VARIANT_COHORTS_QUERY,
} from './queries'

/** A question Sage Brain answers with a fixed SPARQL query */
export type UseCaseExample = {
  /** Unique across all use cases */
  id: string
  question: string
  /** What the result shows, and what to keep in mind when reading it */
  description: string
  query: string
}

/** One way to use Sage Brain, shown on its own page with live examples */
export type UseCase = {
  /** The page's path segment under /UseCases */
  slug: string
  title: string
  summary: string
  /** Pre-fills the Ask page, for questions the examples don't cover */
  askPrompt: string
  examples: UseCaseExample[]
}

/** In the order of the guided tour, which narrows from every source down to one patient */
export const USE_CASES: UseCase[] = [
  {
    slug: 'WhatsInTheGraph',
    title: "See what's in the graph",
    summary:
      'Sage Brain combines the ALS, CCKP and NF portals with Reactome pathways and Open Targets drug data. See which sources it includes and what each portal contributes.',
    askPrompt: 'What types of biological entities are in this knowledge graph?',
    examples: [
      {
        id: 'dataSources',
        question: 'Which data sources does Sage Brain include?',
        description:
          'Each source is loaded as its own graph, named for the source and its snapshot. Sage Brain queries only the latest snapshot of each source.',
        query: DATA_SOURCES_QUERY,
      },
      {
        id: 'portalInventory',
        question: 'What kinds of entities does each portal provide?',
        description:
          'The portals describe their data with the same Biolink vocabulary, so the same kinds of entities can be compared across portals. What each portal provides differs: a blank cell means the portal has no entities of that kind.',
        query: PORTAL_INVENTORY_QUERY,
      },
    ],
  },
  {
    slug: 'MatchingData',
    title: 'Find matching data across portals',
    summary:
      'Each portal labels its data in its own words. Match those labels to find comparable data in several portals.',
    askPrompt: 'Which portals have RNA-seq data from brain tissue?',
    examples: [
      {
        id: 'rnaseqDatasets',
        question:
          'Which portals have RNA-seq datasets, and which tissues and diseases do they share?',
        description:
          'Treating “RNA-seq” and “RNA Sequencing” as the same assay finds RNA-seq datasets in all three portals, and grouping related tissue and disease terms shows where they overlap. This is an estimate: the labels and term groups are matched for this example, not by the portals.',
        query: RNASEQ_DATASETS_QUERY,
      },
    ],
  },
  {
    slug: 'CohortSize',
    title: 'Size a cohort',
    summary:
      'Count the people behind each assay to see whether two portals have enough comparable data to study together.',
    askPrompt:
      'How many people in the ALS portal have whole genome sequencing data?',
    examples: [
      {
        id: 'sharedAssays',
        question:
          'How many people have data for each assay that both the ALS and NF portals record?',
        description:
          'The ALS and NF portals record several of the same assays, so their cohorts can be compared directly. Counts include human files only. A count of zero people can mean that the files lack a person identifier.',
        query: SHARED_ASSAYS_QUERY,
      },
    ],
  },
  {
    slug: 'PatientMolecularData',
    title: "Follow a patient's molecular data",
    summary:
      "Go from a portal's variant data down to the variants found in one patient's tumours.",
    askPrompt:
      'Which genes have the most somatic variant calls in the NF portal?',
    examples: [
      {
        id: 'variantCohorts',
        question: 'Which NF study cohorts have somatic variant calls?',
        description: `The NF portal includes small variant calls (SNPs, insertions and deletions) from several study cohorts. Patient ${EXAMPLE_INDIVIDUAL_ID} is in one of them.`,
        query: VARIANT_COHORTS_QUERY,
      },
      {
        id: 'patientGenotype',
        question: `Which variants were found in patient ${EXAMPLE_INDIVIDUAL_ID}'s tumours?`,
        description:
          'Several tumour specimens from this patient were sequenced. The example looks at protein-changing variants in genes often altered in NF1 tumours. Variants are identified with GA4GH VRS identifiers, so the same variant is recognized in every specimen.',
        query: PATIENT_GENOTYPE_QUERY,
      },
    ],
  },
  {
    slug: 'DrugAndPathwayKnowledge',
    title: 'Connect experiments to drug and pathway knowledge',
    summary:
      "Link the drugs screened on a patient's cells to what Open Targets and Reactome know about their targets, pathways and clinical progress.",
    askPrompt:
      'Which drugs target MAP2K1, and which pathways is MAP2K1 part of?',
    examples: [
      {
        id: 'drugScreening',
        question: `Which drugs were screened on cells from patient ${EXAMPLE_INDIVIDUAL_ID}?`,
        description:
          'A cell line derived from this patient has drug screening data. ChEMBL identifiers connect the screened compounds to their information in Open Targets.',
        query: DRUG_SCREENING_QUERY,
      },
      {
        id: 'targetsAndPathways',
        question:
          'Which proteins do those drugs act on, and which pathways do their targets share with NF1 or with genes associated with ALS?',
        description:
          'Open Targets gives the targets of each drug, and Reactome the pathways each target takes part in. A shared pathway suggests a connection for further study; it does not establish a drug effect. The ALS genes are a literature panel matched by Reactome gene symbol.',
        query: TARGETS_AND_PATHWAYS_QUERY,
      },
      {
        id: 'clinicalStage',
        question:
          "How far has each drug progressed in trials for this patient's tumour types?",
        description:
          'Open Targets reports the furthest clinical stage each drug has reached for each disease. The example looks at the tumour types recorded for this patient.',
        query: CLINICAL_STAGE_QUERY,
      },
    ],
  },
]
