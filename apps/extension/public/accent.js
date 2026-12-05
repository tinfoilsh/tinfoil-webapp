// Runs before the page paints (loaded synchronously from <head>), so a page
// opens in the accent last chosen. ui/theme.ts keeps the copy in this
// origin's localStorage that this reads, and the presets' ids are those of
// packages/chat-ui/src/accent.ts; the default needs no attribute.
try {
  ;(function () {
    var accent = localStorage.getItem('tinfoil-accent')
    if (
      accent === 'oak' ||
      accent === 'teal' ||
      accent === 'twilight' ||
      accent === 'neutral'
    ) {
      document.documentElement.setAttribute('data-accent', accent)
    }
  })()
} catch (_) {}
