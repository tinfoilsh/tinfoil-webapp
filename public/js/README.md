# Plausible Analytics

Locally hosted copy of the Plausible Analytics script, served from our own origin with an SRI hash to keep third-party script sources out of the CSP.

## Local edits

`plausible.js` is not a verbatim copy of upstream. It carries privacy edits that
keep user content out of analytics:

- Only routes in [`ANALYTICS_PATHS`](../../src/utils/analytics-routes.ts) opt in.
  The page passes these paths to the script in `data-paths`. Check the current
  path before sending each pageview or engagement event, including after navigation.
  Missing or empty `data-paths` disables reporting.
- Send only the origin and pathname for the page URL. Omit the referrer,
  custom events, properties, and metadata.
- Use `credentials: 'omit'` and `referrerPolicy: 'no-referrer'` for event requests.

`tests/pages/plausible-analytics.test.ts` asserts each of these.
`tests/pages/clerk-privacy.test.tsx` checks that the rendered SRI hash in
`src/pages/_app.tsx` matches the file. Do not overwrite `plausible.js` with the
stock script.

## Updating

```bash
./public/js/update.sh
```

The script downloads the current upstream to `public/js/plausible.upstream.js`
(gitignored) without touching `plausible.js`. Then:

1. Port upstream changes by hand: `diff public/js/plausible.upstream.js public/js/plausible.js`,
   keeping the local edits above.
2. Delete `plausible.upstream.js`.
3. Recompute the SRI hash and update the `integrity` attribute in
   [src/pages/_app.tsx](../../src/pages/_app.tsx):
   ```bash
   openssl dgst -sha384 -binary public/js/plausible.js | openssl base64 -A
   ```
4. Run `npx vitest run tests/pages/analytics-routes.test.ts tests/pages/plausible-analytics.test.ts tests/pages/clerk-privacy.test.tsx`. It fails until both
   the local edits and the SRI hash are in place.
