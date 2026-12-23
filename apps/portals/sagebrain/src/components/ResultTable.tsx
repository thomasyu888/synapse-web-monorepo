import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import type { SparqlTable } from '@/api/sageBrainApi'

const MAX_HEIGHT_PX = 400

/** A SPARQL result as a table, with one column per variable */
export function ResultTable({ table }: { table: SparqlTable }) {
  if (table.rows.length === 0) {
    return <Typography variant="body1">The query found no results.</Typography>
  }
  return (
    <TableContainer sx={{ maxHeight: MAX_HEIGHT_PX }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            {table.columns.map(column => (
              <TableCell key={column}>{column}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {table.rows.map(row => (
            // The example queries group or de-duplicate their rows, so a row's values identify it
            <TableRow key={JSON.stringify(row)}>
              {table.columns.map(column => (
                <TableCell key={column}>{row[column]}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}
