import { Box, Stack, Typography } from '@mui/material'
import { useEffect, useState } from 'react'
import { SynapseSpinner } from 'synapse-react-client/components/LoadingScreen/LoadingScreen'

/** Says what is loading and for how long, counting from when it is first shown */
export function LoadingStatus({ message }: { message: string }) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0)

  useEffect(() => {
    const startedAt = Date.now()
    const timer = setInterval(
      () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    )
    return () => clearInterval(timer)
  }, [])

  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
      <Box sx={{ flexShrink: 0, pt: 0.25 }}>
        <SynapseSpinner margin="0" />
      </Box>
      <Box>
        <Typography variant="body1" component="p">
          {/* Undoes Bootstrap's block layout and font for <output> */}
          <Box
            component="output"
            sx={{ display: 'inline', p: 0, font: 'inherit', color: 'inherit' }}
          >
            {message}
          </Box>{' '}
          {/* Outside the status, so a screen reader doesn't announce every second */}
          <Box
            component="span"
            aria-hidden
            sx={{
              color: 'text.secondary',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {elapsedSeconds}s
          </Box>
        </Typography>
        <Typography variant="smallText1" component="p" color="text.secondary">
          This is a live query and can take up to a minute.
        </Typography>
      </Box>
    </Stack>
  )
}
