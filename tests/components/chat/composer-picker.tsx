import { ComposerModelSelector } from '@/components/chat/composer-model-selector'
import type { ReasoningEffort } from '@/components/chat/hooks/use-reasoning-effort'
import type { BaseModel } from '@/config/models'
import { useState } from 'react'

export const MODEL: BaseModel = {
  id: 'gpt-oss-120b',
  icon: 'openai.png',
  label: 'GPT-OSS 120B',
  shortLabel: 'GPT-OSS',
  compactLabel: 'GPT-OSS',
  description: 'Reasoning model',
  badges: [],
  reasoning: null,
  deprecated: false,
  multimodal: false,
}

export function ComposerPicker({ model }: { model: BaseModel }) {
  const [isOpen, setOpen] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [effort, setEffort] = useState<ReasoningEffort>('medium')
  return (
    <ComposerModelSelector
      selectedModel={model.id}
      models={[model]}
      autoIntelligence="high"
      isOpen={isOpen}
      onToggle={() => setOpen(!isOpen)}
      onSelect={() => setOpen(false)}
      isDarkMode={false}
      reasoningEffort={effort}
      onEffortChange={setEffort}
      thinkingEnabled={thinking}
      onThinkingEnabledChange={setThinking}
    />
  )
}
