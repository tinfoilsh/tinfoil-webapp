import {
  sanitizeRelativeRedirect,
  stripMessageMarkers,
} from '@/utils/redirect-url'
import { describe, expect, it } from 'vitest'

describe('sanitizeRelativeRedirect', () => {
  it.each([
    '/\t/evil.com',
    '/\r/evil.com',
    '/\n/evil.com',
    '/\x00/evil.com',
    '/path\x7f/evil',
    '//evil.com',
    '/\\evil.com',
    'https://evil.com/settings',
    'javascript:alert(1)',
    'evil.com',
    '',
    null,
    undefined,
    ['/settings'],
  ])('rejects unsafe redirect target %j', (input) => {
    expect(sanitizeRelativeRedirect(input)).toBeNull()
  })

  it.each([
    '/',
    '/settings',
    '/chat/abc?tab=files&view=compact',
    '/project/p1/chat/c1?tab=files#section-2',
    '/settings#settings/privacy',
  ])('keeps valid relative path %s', (path) => {
    expect(sanitizeRelativeRedirect(path)).toBe(path)
  })
})

describe('stripMessageMarkers', () => {
  it.each([
    ['/?q=hello+world', '/'],
    ['/newchat?q=secret', '/newchat'],
    ['/#send=c2VjcmV0', '/'],
    ['/?q=secret#send=c2VjcmV0', '/'],
    ['/newchat?q=secret&view=compact#send=x', '/newchat?view=compact'],
  ])('removes message markers from %s', (input, expected) => {
    expect(stripMessageMarkers(input)).toBe(expected)
  })

  it.each([
    '/',
    '/chat/abc',
    '/c/chat-1?view=compact#bottom',
    '/settings#settings/privacy',
    '/project/p1/chat/c1?tab=files',
  ])('leaves %s untouched', (path) => {
    expect(stripMessageMarkers(path)).toBe(path)
  })
})
