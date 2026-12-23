import {
  Button,
  Card,
  CardActions,
  CardContent,
  Grid,
  Typography,
} from '@mui/material'
import Header from '@sage-bionetworks/synapse-portal-framework/components/Header'
import { SectionLayout } from '@sage-bionetworks/synapse-portal-framework/components/SectionLayout'
import { mergeMeta } from '@sage-bionetworks/synapse-portal-framework/utils/mergeMeta'
import { Link, type MetaArgs, type MetaDescriptor } from 'react-router'
import { getUseCasePath } from '@/config/routeConstants'
import { USE_CASES } from '@/useCases/useCases'

export function meta(args: MetaArgs): MetaDescriptor[] {
  return mergeMeta(args, [
    { title: import.meta.env.VITE_PORTAL_NAME },
    { name: 'description', content: import.meta.env.VITE_PORTAL_DESCRIPTION },
  ])
}

export default function HomePage() {
  return (
    <>
      <Header />
      <SectionLayout
        title="How you can use Sage Brain"
        subtitle="Each use case runs live queries against the knowledge graph. In order, they make a guided tour that narrows from every source down to one patient."
      >
        <Grid container spacing={3}>
          {USE_CASES.map(useCase => (
            <Grid key={useCase.slug} size={{ xs: 12, sm: 6, md: 4 }}>
              <Card
                variant="outlined"
                sx={{
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                <CardContent sx={{ flexGrow: 1 }}>
                  <Typography variant="headline3" component="h3" gutterBottom>
                    {useCase.title}
                  </Typography>
                  <Typography variant="body1">{useCase.summary}</Typography>
                </CardContent>
                <CardActions>
                  <Button
                    component={Link}
                    to={getUseCasePath(useCase.slug)}
                    aria-label={`See examples: ${useCase.title}`}
                  >
                    See examples
                  </Button>
                </CardActions>
              </Card>
            </Grid>
          ))}
        </Grid>
      </SectionLayout>
    </>
  )
}
