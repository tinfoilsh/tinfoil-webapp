import {
  creditsAllowed,
  creditsMetadataPatch,
} from '@tinfoil/chat-client/api-credits-consent'
import { expect, it } from 'vitest'

it('keeps each payer independent across partial metadata updates and legacy choices', () => {
  const org = 'org_acme'
  const other = 'org_other'
  const disabled = creditsMetadataPatch({}, org, false).unsafeMetadata
  expect(disabled).toEqual({ api_credits_enabled_org_acme: false })
  expect(creditsAllowed(disabled, org)).toBe(false)
  expect(creditsAllowed(disabled, null)).toBe(true)
  expect(creditsAllowed(disabled, other)).toBe(true)
  const choices = { api_credits_workspaces: [org], ...disabled }
  expect(creditsAllowed(choices, org)).toBe(false)
  expect(creditsAllowed(choices, null)).toBe(false)
  const enabled = {
    ...choices,
    ...creditsMetadataPatch(choices, null, true).unsafeMetadata,
  }
  expect(creditsAllowed(enabled, null)).toBe(true)
  expect(creditsAllowed(enabled, org)).toBe(false)
})

it('removes opt-outs from the old allowlist without resending other settings', () => {
  const metadata = {
    api_credits_workspaces: ['personal', 'org_acme'],
    has_completed_onboarding: true,
  }
  expect(creditsMetadataPatch(metadata, 'org_acme', false)).toEqual({
    unsafeMetadata: {
      api_credits_enabled_org_acme: false,
      api_credits_workspaces: ['personal'],
    },
  })
  expect(creditsMetadataPatch(metadata, null, false)).toEqual({
    unsafeMetadata: {
      api_credits_enabled_personal: false,
      api_credits_workspaces: ['org_acme'],
    },
  })
})

it('never interprets unavailable or corrupt metadata as permission to spend', () => {
  for (const metadata of [
    null,
    undefined,
    [],
    { api_credits_enabled_personal: 'true' },
    { api_credits_workspaces: null },
  ]) {
    expect(creditsAllowed(metadata, null)).toBe(false)
  }
})
