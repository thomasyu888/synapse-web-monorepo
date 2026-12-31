/*
 * SPARQL for the use-case examples, from the Sage Brain guided demo (Sage_Brain demo/index.html at
 * 19226f2e), where each query was verified against live data.
 *
 * Named graphs are `urn:sagebrain:{source}:{snapshot}`, and the Sage Brain API exposes only the
 * latest published snapshot of each source. So instead of naming a dated graph, each block reads
 * `GRAPH ?<source>`: the block's vocabulary (nf:, alskp:, the CCKP portal terms, Open Targets'
 * associations, Reactome's sb:participates_in) exists in one source only, which picks the graph.
 * Keeping a block inside one graph also keeps its rdfs:label lookups from matching labels another
 * source gives the same IRI, and avoids scanning the merged default graph.
 *
 * On prod's ~32M live triples, Neptune's own join order can run a reasonable query past its
 * 120 s limit. So the queries start from their most specific value (the patient's IRI, not a text
 * filter on every IRI), and the heaviest pin that order with Neptune's joinOrder query hint.
 */

/** The patient the patient-level examples follow */
export const EXAMPLE_INDIVIDUAL_ID = 'JH-2-002'

/** The NF portal's IRI for {@link EXAMPLE_INDIVIDUAL_ID} */
export const EXAMPLE_INDIVIDUAL_IRI = `http://nf-osi.github.com/terms#individual/${EXAMPLE_INDIVIDUAL_ID}`
const EXAMPLE_INDIVIDUAL = `<${EXAMPLE_INDIVIDUAL_IRI}>`

/*
 * The ALS lane of the pathway example is anchored on a literature gene panel matched by symbol in
 * Reactome. The ALS portal publishes no gene entities, so there is nothing there to join on.
 */
export const ALS_GENE_PANEL = [
  'SOD1',
  'TARDBP',
  'FUS',
  'C9orf72',
  'OPTN',
  'TBK1',
  'SQSTM1',
  'UBQLN2',
  'VCP',
  'PFN1',
  'NEK1',
  'KIF5A',
  'ANG',
  'ALS2',
  'SETX',
  'VAPB',
  'CHCHD10',
  'MATR3',
  'HNRNPA1',
]

const PREFIXES = `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX nf: <http://nf-osi.github.com/terms#>
PREFIX biolink: <https://w3id.org/biolink/vocab/>
PREFIX obo: <http://purl.obolibrary.org/obo/>
PREFIX sb: <https://w3id.org/synapse/sagebrain#>
PREFIX void: <http://rdfs.org/ns/void#>
PREFIX pav: <http://purl.org/pav/>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX alskp: <https://alskp.synapse.org/terms#>
PREFIX hint: <http://aws.amazon.com/neptune/vocab/v01/QueryHints#>
`

/*
 * Each source's live graph with its size and version, read from the graph's own manifest rather
 * than by counting its triples. Open Targets and Reactome declare a version; the portal snapshots
 * declare a build time instead.
 */
export const DATA_SOURCES_QUERY = `${PREFIXES}SELECT ?g ?triples ?version ?built WHERE {
  GRAPH ?g {
    ?d void:triples ?triples .
    OPTIONAL { ?d pav:version ?version }
    OPTIONAL { ?m prov:generatedAtTime ?built }
  }
} ORDER BY ?g`

/*
 * The same Biolink classes counted in each portal's graph. A portal without any entity of a class
 * returns no row for it: the gaps show what each portal covers.
 */
export const PORTAL_INVENTORY_QUERY = `${PREFIXES}SELECT ?g ?class (COUNT(DISTINCT ?e) AS ?n) WHERE {
  VALUES ?class { biolink:Dataset biolink:Study biolink:Publication
                  biolink:IndividualOrganism biolink:MaterialSample }
  GRAPH ?g { ?e a ?class }
  FILTER(REGEX(STR(?g), "^urn:sagebrain:(nf|als|cckp):"))
} GROUP BY ?g ?class ORDER BY ?g ?class`

/*
 * RNA-seq datasets in all three portals, one row per dataset with its assay, tissue and disease
 * values joined by " | ". NF records tissue on files, so an NF dataset takes the tissues of its
 * parent study's files. The label match is an IN test on the lower-cased label, because a VALUES
 * join here matched unreliably on Neptune.
 *
 * The RNA-seq datasets are found first and the facets are read for those datasets only, so the NF
 * tissue lookup doesn't walk the files of every NF study. Collecting every dataset's facets and
 * keeping the RNA-seq ones afterwards took about 75 s on prod.
 */
export const RNASEQ_DATASETS_QUERY = `${PREFIXES}SELECT ?portal (IF(STRSTARTS(STR(?d), "https://www.synapse.org/Synapse:"),
                   STRAFTER(STR(?d), "Synapse:"), STR(?d)) AS ?dataset)
       (SAMPLE(?name) AS ?datasetName)
       (GROUP_CONCAT(DISTINCT ?a; separator=" | ") AS ?assays)
       (GROUP_CONCAT(DISTINCT ?t; separator=" | ") AS ?tissues)
       (GROUP_CONCAT(DISTINCT ?x; separator=" | ") AS ?diseases)
WHERE {
  hint:Query hint:joinOrder "Ordered" .
  {
    SELECT DISTINCT ?portal ?d WHERE {
      {
        GRAPH ?cckp { ?d <https://w3id.org/mc2-center/cckp-portal/assay> ?assay ; a biolink:Dataset }
        BIND("cckp" AS ?portal)
      } UNION {
        GRAPH ?als { ?d alskp:assay ?assay ; a biolink:Dataset }
        BIND("als" AS ?portal)
      } UNION {
        GRAPH ?nf {
          VALUES ?p { nf:measurementTechnique nf:assay }
          ?d ?p ?assay ; a biolink:Dataset .
        }
        BIND("nf" AS ?portal)
      }
      FILTER(LCASE(STR(?assay)) IN ("rna-seq", "rna sequencing", "bulk rna-seq"))
    }
  }
  {
    GRAPH ?cckp {
      ?d a biolink:Dataset . OPTIONAL { ?d <https://w3id.org/mc2-center/cckp-portal/datasetName> ?name }
      VALUES (?facet ?p) { ("assay" <https://w3id.org/mc2-center/cckp-portal/assay>)
                           ("tissue" <https://w3id.org/mc2-center/cckp-portal/tissue>)
                           ("disease" <https://w3id.org/mc2-center/cckp-portal/tumorType>) }
      ?d ?p ?value . BIND("cckp" AS ?portal)
    }
  } UNION {
    GRAPH ?als {
      ?d a biolink:Dataset . OPTIONAL { ?d alskp:name ?name }
      VALUES (?facet ?p) { ("assay" alskp:assay) ("tissue" alskp:biospecimenType)
                           ("tissue" alskp:CNSRegion) ("disease" alskp:disease) }
      ?d ?p ?value . BIND("als" AS ?portal)
    }
  } UNION {
    GRAPH ?nf {
      ?d a biolink:Dataset . OPTIONAL { ?d nf:name ?name }
      VALUES (?facet ?p) { ("assay" nf:measurementTechnique) ("assay" nf:assay)
                           ("disease" nf:diseaseFocus) ("disease" nf:manifestation) }
      ?d ?p ?value . BIND("nf" AS ?portal)
    }
  } UNION {
    GRAPH ?nf {
      ?d a biolink:Dataset ; nf:parentStudy ?study . OPTIONAL { ?d nf:name ?name }
      ?f nf:parentStudy ?study ; nf:tissue ?value ; a nf:File .
      BIND("nf" AS ?portal) BIND("tissue" AS ?facet)
    }
  }
  BIND(IF(?facet = "assay", ?value, ?unbound) AS ?a)
  BIND(IF(?facet = "tissue", ?value, ?unbound) AS ?t)
  BIND(IF(?facet = "disease", ?value, ?unbound) AS ?x)
}
GROUP BY ?portal ?d
ORDER BY ?portal ?datasetName`

/*
 * Assays present in both the ALS and NF portals, matched on the exact label, with the human files
 * and distinct human people behind each. The join on ?assay is the intersection.
 * - Species is read off the file, because an NF individual records no species. Without it, NF
 *   would count model organisms as people.
 * - The joins run in the order written: ALS first, because it is the small graph, and each side
 *   starting from its human files. Left to Neptune, the query ran past the 120 s limit on prod
 *   every time; in this form it returns the same rows in about 12 s.
 * - NF people are counted by individualID, over both routes from a file to a person: the file's
 *   own annotation and the specimen it came from. Neither route alone is complete.
 */
export const SHARED_ASSAYS_QUERY = `${PREFIXES}SELECT ?assay ?nfFiles ?nfIndividuals ?alsFiles ?alsIndividuals WHERE {
  hint:Query hint:joinOrder "Ordered" .
  { SELECT ?assay (COUNT(DISTINCT ?pf) AS ?alsFiles) (COUNT(DISTINCT ?subj) AS ?alsIndividuals)
    WHERE { GRAPH ?als {
      ?pf alskp:species "Homo sapiens" ; alskp:assay ?assay ; a alskp:PortalFile .
      OPTIONAL { ?pf alskp:globalSubjectId ?subj }
    } } GROUP BY ?assay }
  { SELECT ?assay (COUNT(DISTINCT ?f) AS ?nfFiles) (COUNT(DISTINCT ?iid) AS ?nfIndividuals)
    WHERE { GRAPH ?nf {
      ?f nf:species "Homo sapiens" ; nf:assay ?assay ; a nf:File .
      OPTIONAL {
        { ?f nf:individualID ?iid }
        UNION
        { ?spec nf:hasFile ?f ; nf:fromIndividual ?ind . ?ind nf:individualID ?iid }
      }
    } } GROUP BY ?assay }
} ORDER BY DESC(?nfFiles)`

/*
 * The study cohorts behind NF's somatic variant calls. The variant types show that the calls are
 * small variants only (SNP, insertion, deletion).
 * - This reads all ~620k variant observations, so it is the slowest example query. Reading every
 *   property in one pass ran past the 120 s limit on prod, so each count is its own sub-SELECT and
 *   the four-row results are joined.
 * - Neptune's DFE engine (the useDFE hint) runs these counts about 2.5 times as fast as the default
 *   engine. In this form the query takes about 30 s.
 */
export const VARIANT_COHORTS_QUERY = `${PREFIXES}SELECT ?study ?individuals ?specimens ?observations ?variants ?variantTypes WHERE {
  hint:Query hint:useDFE true .
  { SELECT ?ds (COUNT(?obs) AS ?observations)
    WHERE { GRAPH ?nf { ?obs nf:fromVariantDataset ?ds } } GROUP BY ?ds }
  { SELECT ?ds (COUNT(DISTINCT ?variant) AS ?variants)
    WHERE { GRAPH ?nf { ?obs nf:fromVariantDataset ?ds ; nf:observesVariant ?variant } } GROUP BY ?ds }
  { SELECT ?ds (COUNT(DISTINCT ?ind) AS ?individuals)
    WHERE { GRAPH ?nf { ?obs nf:fromVariantDataset ?ds ; nf:fromIndividual ?ind } } GROUP BY ?ds }
  { SELECT ?ds (COUNT(DISTINCT ?spec) AS ?specimens)
    WHERE { GRAPH ?nf { ?obs nf:fromVariantDataset ?ds ; nf:fromSpecimen ?spec } } GROUP BY ?ds }
  { SELECT ?ds (GROUP_CONCAT(DISTINCT ?vt; separator=" | ") AS ?variantTypes)
    WHERE { GRAPH ?nf { ?obs nf:fromVariantDataset ?ds ; nf:variantType ?vt } } GROUP BY ?ds }
  GRAPH ?nf { ?ds rdfs:label ?study }
} ORDER BY ?study`

/*
 * Protein-changing variants in genes often altered in NF1 tumours, in each of the patient's
 * sequenced specimens. The consequence terms are Sequence Ontology classes: missense, stop gained,
 * frameshift, inframe deletion and insertion, start lost, and splice region.
 * - The joins run in the order written, starting from the patient's ~1,600 variant observations.
 *   Left to Neptune, the query started from all ~620k observations and ran past the 120 s limit
 *   on prod; in this form it returns the same rows in about 1 s.
 * - Only NF uses these predicates, so the patterns read the live graphs' union directly, as in
 *   the form that was timed.
 */
export const PATIENT_GENOTYPE_QUERY = `${PREFIXES}SELECT DISTINCT ?specimenID ?symbol ?change ?vrs ?tumorType
WHERE {
  hint:Query hint:joinOrder "Ordered" .
  ?obs nf:fromIndividual ${EXAMPLE_INDIVIDUAL} .
  ?obs nf:hasConsequence ?so .
  VALUES ?so { obo:SO_0001583 obo:SO_0001587 obo:SO_0001578 obo:SO_0001589
               obo:SO_0001822 obo:SO_0001821 obo:SO_0002012 }
  ?obs nf:affectedGene ?gene .
  ?gene nf:geneSymbol ?symbol .
  VALUES ?symbol { "NF1" "NF2" "SUZ12" "EED" "TP53" "CDKN2A" }
  ?gene a biolink:Gene .
  ?obs nf:observesVariant ?variant ; nf:fromSpecimen ?specimen .
  ?variant nf:vrsId ?vrs .
  ?specimen nf:specimenID ?specimenID .
  OPTIONAL { ?obs nf:aminoacidChange ?change }
  OPTIONAL { ?specimen nf:hasFile ?f . ?f nf:tumorType ?tumorType }
} ORDER BY ?symbol ?specimenID`

/* The compounds screened on files from the patient's specimens, most-screened first */
export const DRUG_SCREENING_QUERY = `${PREFIXES}SELECT ?compound (SAMPLE(?name) AS ?compoundName)
       (COUNT(DISTINCT ?file) AS ?files)
       (GROUP_CONCAT(DISTINCT ?sid; separator=" | ") AS ?specimens)
WHERE {
  hint:Query hint:joinOrder "Ordered" .
  GRAPH ?nf {
    ?specimen nf:fromIndividual ${EXAMPLE_INDIVIDUAL} ; nf:hasFile ?file .
    ?file nf:compound ?compound .
    OPTIONAL { ?file nf:compoundName ?name }
    OPTIONAL { ?file nf:specimenID ?sid }
  }
}
GROUP BY ?compound
ORDER BY DESC(?files)`

const PATIENT_COMPOUNDS = `{
    SELECT DISTINCT ?c WHERE {
      GRAPH ?nf {
        ?specimen nf:fromIndividual ${EXAMPLE_INDIVIDUAL} ; nf:hasFile ?file .
        ?file nf:compound ?c .
      }
    }
  }`

/*
 * The screened drugs' targets, with two pathway lanes off the same drug list, so the result shows
 * that the drugs aren't tied to one disease:
 * - sharedPathways: Reactome pathways a target shares with NF1, minus three umbrella pathways
 * - alsPathways: autophagy pathways a target shares with a gene associated with ALS. "phagy" also
 *   catches Aggrephagy, which doesn't contain "autophagy".
 * The ALS lane is aggregated per target in its own sub-SELECT. As a second plain OPTIONAL it
 * cross-multiplies with the NF1 lane and the query takes about five times as long.
 */
export const TARGETS_AND_PATHWAYS_QUERY = `${PREFIXES}SELECT ?drug ?action ?targetSymbol ?targetType ?alsPathways ?alsGenes
       (GROUP_CONCAT(DISTINCT ?pathwayLabel; separator=" | ") AS ?sharedPathways)
WHERE {
  hint:Query hint:joinOrder "Ordered" .
  ${PATIENT_COMPOUNDS}
  GRAPH ?openTargets {
    ?a biolink:subject ?c ; a biolink:ChemicalAffectsGeneAssociation ;
       biolink:object ?target ;
       sb:action_type ?action ; sb:target_type ?targetType .
    ?c rdfs:label ?drug .
    ?target rdfs:label ?targetSymbol .
  }
  OPTIONAL {
    GRAPH ?reactome {
      ?patientGene rdfs:label "NF1" ; sb:participates_in ?pw .
      ?target sb:participates_in ?pw .
      ?pw rdfs:label ?pathwayLabel .
      FILTER(?pathwayLabel NOT IN ("Disease", "Signal Transduction",
        "Diseases of signal transduction by growth factor receptors and second messengers"))
    }
  }
  OPTIONAL {
    SELECT ?target
           (GROUP_CONCAT(DISTINCT ?alsPathway; separator=" | ") AS ?alsPathways)
           (GROUP_CONCAT(DISTINCT ?alsSym;     separator=" | ") AS ?alsGenes)
    WHERE {
      GRAPH ?reactome {
        VALUES ?alsSym { ${ALS_GENE_PANEL.map(symbol => `"${symbol}"`).join(' ')} }
        ?alsGene rdfs:label ?alsSym ; sb:participates_in ?pwA .
        ?target sb:participates_in ?pwA .
        ?pwA rdfs:label ?alsPathway .
        FILTER(CONTAINS(LCASE(?alsPathway), "phagy"))
      }
    } GROUP BY ?target
  }
}
GROUP BY ?drug ?action ?targetSymbol ?targetType ?alsPathways ?alsGenes
ORDER BY ?drug ?targetSymbol`

/* The furthest clinical stage Open Targets reports for each screened drug in each of the patient's tumour types */
export const CLINICAL_STAGE_QUERY = `${PREFIXES}SELECT DISTINCT ?drug ?disease ?stage
WHERE {
  hint:Query hint:joinOrder "Ordered" .
  ${PATIENT_COMPOUNDS}
  {
    SELECT DISTINCT ?tumorClass WHERE {
      GRAPH ?nf {
        ?patientFile nf:individualID "${EXAMPLE_INDIVIDUAL_ID}" ; nf:tumorClass ?tumorClass .
      }
    }
  }
  GRAPH ?openTargets {
    ?a biolink:subject ?c ; biolink:object ?tumorClass ;
       a biolink:ChemicalOrDrugOrTreatmentToDiseaseOrPhenotypicFeatureAssociation ;
       sb:max_clinical_stage ?stage .
    ?c rdfs:label ?drug .
    ?tumorClass rdfs:label ?disease .
  }
}
ORDER BY ?drug ?disease`
