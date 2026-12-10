import type { MatcherFunction } from '@testing-library/react'

// Finds the element that shows a text of a reply whole, also while the reply
// streams and shows each word in an element of its own.
export const replyText =
  (text: string): MatcherFunction =>
  (_content, element) =>
    element?.textContent === text &&
    ![...element.children].some((child) => child.textContent === text)
