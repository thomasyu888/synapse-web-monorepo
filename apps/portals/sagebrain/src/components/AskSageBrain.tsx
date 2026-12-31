import { Avatar, List } from '@mui/material'
import type { TraceEvent } from '@sage-bionetworks/synapse-types'
import { useMutation } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import ChatInputArea from 'synapse-react-client/components/SynapseChat/components/ChatInputArea/ChatInputArea'
import SuggestedPrompts from 'synapse-react-client/components/SynapseChat/components/SuggestedPrompts/SuggestedPrompts'
import SynapseChatInteraction from 'synapse-react-client/components/SynapseChat/SynapseChatInteraction'
import { DEFAULT_CHAT_ATTACHMENT_POLICY } from 'synapse-react-client/components/SynapseChat/utils/constants'
import type { ChatAttachment } from 'synapse-react-client/components/SynapseChat/utils/types'
import { AgentStep, AskJob, runSageBrainJob } from '@/api/sageBrainApi'

export const EXAMPLE_QUESTIONS = [
  'What types of biological entities are in this knowledge graph?',
  'Which assays are shared between the ALS and NF portals?',
  'Which drugs were screened on cells derived from patient JH-2-002?',
]

export const NO_ANSWER_TEXT = 'Sage Brain finished without an answer.'

const AGENT_AVATAR = (
  <Avatar sx={{ bgcolor: 'primary.main', fontSize: '14px' }}>SB</Avatar>
)
const USER_AVATAR = <Avatar />
const NO_ATTACHMENTS: ChatAttachment[] = []

function codeBlock(code: string, language = ''): string {
  // The trailing newline closes the fence before SynapseChatInteraction appends the next message
  return `\`\`\`${language}\n${code}\n\`\`\`\n`
}

function describeStep(step: AgentStep): string {
  if (step.type === 'tool_call') {
    return `Ran a SPARQL query:\n\n${codeBlock(step.sparql ?? '', 'sparql')}`
  }
  return `Got a result:\n\n${codeBlock(step.error ?? step.preview ?? '')}`
}

function toReasoningTraceEvent(text: string, index: number): TraceEvent {
  // SynapseChatInteraction reads trace events in the Bedrock Converse shape the Synapse agent
  // emits, and shows only their reasoning text
  return {
    timestamp: index,
    message: JSON.stringify({
      output: {
        message: {
          content: [{ reasoningContent: { reasoningText: { text } } }],
        },
      },
    }),
  }
}

// SynapseChatInteraction shows its spinner until it has response text, so a finished job always
// gets some
function getAnswerText(job: AskJob): string {
  return job.answer?.trim() ? job.answer : NO_ANSWER_TEXT
}

/** The agent's steps, then its progress message while it works, as chat trace events */
function toTraceEvents(job: AskJob | undefined): TraceEvent[] {
  const texts = (job?.steps ?? []).map(describeStep)
  if (job?.status_detail && job.status !== 'complete') {
    texts.push(job.status_detail)
  }
  return texts.map(toReasoningTraceEvent)
}

type AskSageBrainProps = {
  accessToken: string
  initialQuestion?: string
}

/**
 * Asks the Sage Brain agent a question and shows its answer, with the SPARQL it ran as the
 * answer's trace. The agent keeps no conversation history, so each question replaces the last.
 */
export function AskSageBrain({
  accessToken,
  initialQuestion = '',
}: AskSageBrainProps) {
  const [question, setQuestion] = useState(initialQuestion)
  const [progress, setProgress] = useState<AskJob>()
  const {
    mutate: ask,
    variables: askedQuestion,
    data: answeredJob,
    error,
    isPending,
    submittedAt,
  } = useMutation({
    mutationFn: (questionToAsk: string) =>
      runSageBrainJob<AskJob>(
        '/ask',
        { question: questionToAsk },
        accessToken,
        setProgress,
      ),
    onMutate: () => setProgress(undefined),
  })
  const trace = useMemo(
    () => toTraceEvents(answeredJob ?? progress),
    [answeredJob, progress],
  )

  return (
    <>
      <ChatInputArea
        value={question}
        onValueChange={setQuestion}
        attachments={NO_ATTACHMENTS}
        onAttachmentsChange={() => undefined}
        attachmentPolicy={DEFAULT_CHAT_ATTACHMENT_POLICY}
        onSend={sentQuestion => {
          ask(sentQuestion)
          setQuestion('')
        }}
        placeholder="Ask a question about the Sage Brain knowledge graph"
        disabled={isPending}
      />
      {askedQuestion ? (
        <List>
          <SynapseChatInteraction
            key={submittedAt}
            userMessage={askedQuestion}
            chatResponseText={answeredJob && getAnswerText(answeredJob)}
            chatResponseTrace={trace}
            chatErrorReason={error?.message}
            isAwaitingResponse={isPending}
            agentAvatar={AGENT_AVATAR}
            userAvatar={USER_AVATAR}
          />
        </List>
      ) : (
        <SuggestedPrompts prompts={EXAMPLE_QUESTIONS} onSelect={setQuestion} />
      )}
    </>
  )
}
