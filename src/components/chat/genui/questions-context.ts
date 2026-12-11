import type { QuestionAnswering } from '@tinfoil/chat-ui/questions-card'
import { createContext } from 'react'

export type { QuestionAnswering }

export const QuestionsContext = createContext<QuestionAnswering | null>(null)
