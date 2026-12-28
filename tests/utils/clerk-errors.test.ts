import { getClerkErrorMessage, hasClerkErrorCode } from '@/utils/clerk-errors'
import { describe, expect, it } from 'vitest'

describe('getClerkErrorMessage', () => {
  it('prefers an actionable nested message over the generic API message', () => {
    expect(
      getClerkErrorMessage(
        {
          message: 'Clerk API error',
          errors: [{ message: 'Enter the current authenticator code.' }],
        },
        'Something went wrong.',
      ),
    ).toBe('Enter the current authenticator code.')
  })

  it('prefers a nested long message when Clerk provides both forms', () => {
    expect(
      getClerkErrorMessage(
        {
          errors: [
            {
              message: 'Incorrect code.',
              longMessage: 'The authenticator code is incorrect.',
            },
          ],
        },
        'Something went wrong.',
      ),
    ).toBe('The authenticator code is incorrect.')
  })
})

describe('hasClerkErrorCode', () => {
  it('finds a code among the errors of an API response', () => {
    const error = {
      code: 'api_response_error',
      errors: [
        { code: 'form_param_format_invalid' },
        { code: 'strategy_for_user_invalid' },
      ],
    }
    expect(hasClerkErrorCode(error, 'strategy_for_user_invalid')).toBe(true)
    expect(hasClerkErrorCode(error, 'api_response_error')).toBe(false)
    expect(hasClerkErrorCode(error, 'form_identifier_not_found')).toBe(false)
  })

  it('reads the code of an error that carries no nested errors', () => {
    expect(hasClerkErrorCode({ code: 'network_error' }, 'network_error')).toBe(
      true,
    )
    expect(
      hasClerkErrorCode({ message: 'network_error' }, 'network_error'),
    ).toBe(false)
    expect(hasClerkErrorCode(null, 'network_error')).toBe(false)
  })
})
