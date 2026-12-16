import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Card,
  CardContent,
  Stack,
  Typography,
} from '@mui/material'
import { useMutation } from '@tanstack/react-query'
import { useId } from 'react'
import { ErrorBanner } from 'synapse-react-client/components/error/ErrorBanner'
import MarkdownSynapse from 'synapse-react-client/components/Markdown/MarkdownSynapse'
import { runSparqlQuery } from '@/api/sageBrainApi'
import type { UseCaseExample } from '@/useCases/useCases'
import { ResultTable } from './ResultTable'

type ExampleCardProps = {
  example: UseCaseExample
  accessToken: string
}

/** A use-case example: its question, a button that runs its query live, the result, and the SPARQL */
export function ExampleCard({ example, accessToken }: ExampleCardProps) {
  const headingId = useId()
  const sparqlId = useId()
  const {
    mutate: runQuery,
    data: result,
    error,
    isPending,
  } = useMutation({
    mutationFn: () => runSparqlQuery(example.query, accessToken),
  })

  return (
    <Card variant="outlined" component="section" aria-labelledby={headingId}>
      <CardContent>
        <Stack spacing={2}>
          <Typography variant="headline3" component="h3" id={headingId}>
            {example.question}
          </Typography>
          <Typography variant="body1">{example.description}</Typography>
          <Box>
            <Button
              variant="contained"
              loading={isPending}
              onClick={() => runQuery()}
            >
              {result ? 'Run again' : 'Run query'}
            </Button>
          </Box>
          <ErrorBanner error={error} />
          {result && <ResultTable table={result} />}
          <Accordion variant="outlined" disableGutters>
            <AccordionSummary
              expandIcon={<ExpandMoreIcon />}
              id={`${sparqlId}-summary`}
              aria-controls={`${sparqlId}-details`}
            >
              SPARQL query
            </AccordionSummary>
            <AccordionDetails>
              <MarkdownSynapse
                markdown={`\`\`\`sparql\n${example.query}\n\`\`\``}
              />
            </AccordionDetails>
          </Accordion>
        </Stack>
      </CardContent>
    </Card>
  )
}
