import { analyticsExcluded } from '@/utils/analytics-routes'
import { describe, expect, it } from 'vitest'

describe('analyticsExcluded', () => {
  it.each([
    '/',
    '/newchat',
    '/newchat/',
    '/chat',
    '/chat/local/abc?x=1',
    '/share/abc#f',
    '/project',
    '/project/p1',
    '/project/p1/?view=files#section',
    '/project/p1/chat',
    '/project/p1/chat/c1',
    '/connectors/callback?code=c&state=s',
  ])('excludes %s', (path) => expect(analyticsExcluded(path)).toBe(true))
  it.each(['/projects', '/signin', '/harness-docs', '/no-such-page'])(
    'tracks %s',
    (path) => expect(analyticsExcluded(path)).toBe(false),
  )
})
