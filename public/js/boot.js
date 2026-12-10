// Runs before first paint (loaded synchronously from <head>). Kept as a
// file rather than inline so the page needs no 'unsafe-inline' or hashes
// in script-src; WEBCAT verifies it like any other asset.

try {
  ;(function () {
    var themeMode = localStorage.getItem('tinfoil-settings-theme-mode')
    var theme

    // If no themeMode, check 'tinfoil-settings-theme'
    if (!['dark', 'light', 'system'].includes(themeMode)) {
      var legacyTheme = localStorage.getItem('tinfoil-settings-theme')
      themeMode =
        legacyTheme === 'dark' || legacyTheme === 'light'
          ? legacyTheme
          : 'system'
    }

    if (themeMode === 'system') {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
    } else {
      theme = themeMode
    }

    document.documentElement.setAttribute('data-theme', theme)
    if (theme === 'dark') {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
    // The browser paints its canvas before the theme stylesheet is available.
    var colorScheme = document.querySelector('meta[name="color-scheme"]')
    if (colorScheme) colorScheme.content = theme
  })()
} catch (_) {}

try {
  ;(function () {
    var font = localStorage.getItem('tinfoil-settings-chat-font')
    if (
      font === 'serif' ||
      font === 'book' ||
      font === 'mono' ||
      font === 'code' ||
      font === 'hyperlegible' ||
      font === 'dyslexic'
    ) {
      document.documentElement.setAttribute('data-chat-font', font)
    }
  })()
} catch (_) {}

try {
  ;(function () {
    var accent = localStorage.getItem('tinfoil-settings-accent')
    if (
      accent === 'blue' ||
      accent === 'oak' ||
      accent === 'twilight' ||
      accent === 'neutral'
    ) {
      document.documentElement.setAttribute('data-accent', accent)
    }
  })()
} catch (_) {}

try {
  ;(function () {
    var size = localStorage.getItem('tinfoil-settings-chat-text-size')
    if (
      size === 'small' ||
      size === 'large' ||
      size === 'x-large' ||
      size === 'xx-large'
    ) {
      document.documentElement.setAttribute('data-chat-text-size', size)
    }
  })()
} catch (_) {}

try {
  ;(function () {
    var viewport = window.visualViewport
    var h =
      (viewport && viewport.height * viewport.scale) ||
      window.innerHeight ||
      document.documentElement.clientHeight
    if (h) {
      document.documentElement.style.setProperty(
        '--app-height',
        Math.round(h) + 'px',
      )
    }
  })()
} catch (_) {}
