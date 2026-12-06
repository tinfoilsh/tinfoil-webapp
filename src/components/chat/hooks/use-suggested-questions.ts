import { useState } from 'react'
import type { IconType } from 'react-icons'
import {
  PiAirplaneTilt,
  PiBarbell,
  PiBriefcase,
  PiBug,
  PiCloudSun,
  PiCookingPot,
  PiEnvelopeSimple,
  PiGift,
  PiNewspaper,
  PiWallet,
} from 'react-icons/pi'

export type SuggestedQuestion = {
  id: string
  text: string
  Icon: IconType
}

// The questions a new chat can suggest, the same as the iOS app's.
const SUGGESTED_QUESTIONS: readonly SuggestedQuestion[] = [
  {
    id: 'weather',
    text: "What's the weather near me today?",
    Icon: PiCloudSun,
  },
  {
    id: 'trip',
    text: 'What do you recommend I do on my trip?',
    Icon: PiAirplaneTilt,
  },
  {
    id: 'cooking',
    text: "What can I cook with what's in my fridge?",
    Icon: PiCookingPot,
  },
  {
    id: 'email',
    text: 'Can you help me reply to an email?',
    Icon: PiEnvelopeSimple,
  },
  {
    id: 'workout',
    text: "What's a quick workout I can do at home?",
    Icon: PiBarbell,
  },
  { id: 'news', text: "What are today's top news stories?", Icon: PiNewspaper },
  {
    id: 'interview',
    text: 'How should I prepare for my job interview?',
    Icon: PiBriefcase,
  },
  {
    id: 'budget',
    text: 'Can you help me plan a monthly budget?',
    Icon: PiWallet,
  },
  { id: 'gift', text: "What's a thoughtful gift for a friend?", Icon: PiGift },
  { id: 'code', text: 'Can you help me find a bug in my code?', Icon: PiBug },
]

const SUGGESTED_QUESTION_COUNT = 3

// Shuffles only the first places of a copy of the list, so no question is
// picked twice.
function pickSuggestedQuestions(): readonly SuggestedQuestion[] {
  const pool = [...SUGGESTED_QUESTIONS]
  for (let i = 0; i < SUGGESTED_QUESTION_COUNT; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, SUGGESTED_QUESTION_COUNT)
}

// The questions the open chat suggests, picked again each time it becomes a
// new chat (whose id is empty) and kept while it stays open, also once its
// first message gives it an id.
export function useSuggestedQuestions(
  chatId: string,
): readonly SuggestedQuestion[] {
  const [suggested, setSuggested] = useState(() => ({
    chatId,
    questions: pickSuggestedQuestions(),
  }))
  if (suggested.chatId === chatId) return suggested.questions
  const next = {
    chatId,
    questions: chatId ? suggested.questions : pickSuggestedQuestions(),
  }
  setSuggested(next)
  return next.questions
}
