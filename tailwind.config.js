const defaultTheme = require('tailwindcss/defaultTheme')
const { radius } = require('./src/lib/radius')
const TINFOIL_TWILIGHT_RGB = '107 91 149'
// The factor of the conversation's text size setting (see globals.css). It is
// only set inside the conversation and the composer, so a length multiplied
// by it keeps its size everywhere else.
const CHAT_TEXT_SCALE = 'var(--chat-text-scale, 1)'
const scaleWithChatText = (length) => `calc(${length} * ${CHAT_TEXT_SCALE})`
// A unitless line height already follows its font size.
const isUnitless = (value) => !Number.isNaN(Number(value))

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['class'],
  content: [
    './src/**/*.{js,ts,jsx,tsx,mdx}',
    './packages/chat-ui/src/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        // Use CSS vars from next/font for consistency across apps
        sans: [
          'var(--font-aeonik)',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Arial',
          'Noto Sans',
          'sans-serif',
          'Apple Color Emoji',
          'Segoe UI Emoji',
        ],
        display: ['var(--font-aeonik)', 'sans-serif'],
        'aeonik-fono': ['var(--font-aeonik-fono)', 'sans-serif'],
        aeonik: ['var(--font-aeonik)', 'sans-serif'],
        system: [
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Helvetica Neue',
          'Helvetica',
          'Arial',
          'sans-serif',
        ],
        opendyslexic: ['var(--font-opendyslexic)', 'sans-serif'],
        lora: ['var(--font-lora)', 'serif'],
        'atkinson-hyperlegible-next': [
          'var(--font-atkinson-hyperlegible-next)',
          'sans-serif',
        ],
        literata: ['var(--font-literata)', 'serif'],
        openmono: ['var(--font-openmono)', 'monospace'],
        // User-selected chat font, resolved via the data-chat-font attribute
        // on <html> (see globals.css)
        chat: ['var(--font-chat)'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
      // Tailwind's own sizes times the conversation's text size, so that
      // every text utility inside the conversation follows the setting
      // without the components that use them knowing about it.
      fontSize: {
        ...Object.fromEntries(
          Object.entries(defaultTheme.fontSize).map(
            ([name, [size, { lineHeight }]]) => [
              name,
              [
                scaleWithChatText(size),
                {
                  lineHeight: isUnitless(lineHeight)
                    ? lineHeight
                    : scaleWithChatText(lineHeight),
                },
              ],
            ],
          ),
        ),
        // Tailwind's scale continued below xs (11px and 10px), for the small
        // labels inside the conversation. They set no line height, so a
        // label keeps the one of the text around it.
        '2xs': scaleWithChatText('0.6875rem'),
        '3xs': scaleWithChatText('0.625rem'),
      },
      // prose-sm sets a size of its own instead of a text utility's; the
      // sizes inside prose are relative to it.
      typography: ({ theme }) => ({
        sm: { css: { fontSize: theme('fontSize.sm')[0] } },
      }),
      borderRadius: {
        '3xl': '1.125rem',
        '4xl': '0.75rem',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        'site-sm': radius.sm,
        'site-md': radius.md,
        'site-lg': radius.lg,
        'site-base': radius.base,
        'site-control': radius.control,
        'site-tab': radius.tab,
      },
      colors: {
        background: 'hsl(var(--background) / <alpha-value>)',
        foreground: 'hsl(var(--foreground) / <alpha-value>)',
        card: {
          DEFAULT: 'hsl(var(--card) / <alpha-value>)',
          foreground: 'hsl(var(--card-foreground) / <alpha-value>)',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover) / <alpha-value>)',
          foreground: 'hsl(var(--popover-foreground) / <alpha-value>)',
        },
        primary: {
          DEFAULT: 'hsl(var(--primary) / <alpha-value>)',
          foreground: 'hsl(var(--primary-foreground) / <alpha-value>)',
          hover: 'hsl(var(--primary-hover) / <alpha-value>)',
          active: 'hsl(var(--primary-active) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary) / <alpha-value>)',
          foreground: 'hsl(var(--secondary-foreground) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted) / <alpha-value>)',
          foreground: 'hsl(var(--muted-foreground) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent) / <alpha-value>)',
          foreground: 'hsl(var(--accent-foreground) / <alpha-value>)',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive) / <alpha-value>)',
          foreground: 'hsl(var(--destructive-foreground) / <alpha-value>)',
        },
        border: 'hsl(var(--border) / <alpha-value>)',
        input: 'hsl(var(--input) / <alpha-value>)',
        ring: 'hsl(var(--ring) / <alpha-value>)',
        link: 'hsl(var(--link) / <alpha-value>)',
        highlight: 'hsl(var(--highlight) / <alpha-value>)',
        brand: {
          dark: 'hsl(var(--color-brand-dark) / <alpha-value>)',
          light: 'hsl(var(--color-brand-light) / <alpha-value>)',
          'accent-dark': 'hsl(var(--color-accent-dark) / <alpha-value>)',
          'accent-dark-darker':
            'hsl(var(--color-accent-dark-darker) / <alpha-value>)',
          'accent-light': 'hsl(var(--color-accent-light) / <alpha-value>)',
          'accent-light-darker':
            'hsl(var(--color-accent-light-darker) / <alpha-value>)',
        },
        // Mirrors the secondary Twilight accent in @tinfoil/tailwind-preset.
        'tinfoil-twilight': {
          DEFAULT: `rgb(${TINFOIL_TWILIGHT_RGB})`,
          hover: '#605185',
          darker: '#524573',
          light: '#A89ACB',
          subtle: `rgb(${TINFOIL_TWILIGHT_RGB} / 0.10)`,
          soft: `rgb(${TINFOIL_TWILIGHT_RGB} / 0.30)`,
          medium: `rgb(${TINFOIL_TWILIGHT_RGB} / 0.60)`,
          bold: `rgb(${TINFOIL_TWILIGHT_RGB} / 0.90)`,
        },
        surface: {
          canvas: 'hsl(var(--surface-canvas) / <alpha-value>)',
          raised: 'hsl(var(--surface-raised) / <alpha-value>)',
          muted: 'hsl(var(--surface-muted) / <alpha-value>)',
          background: 'hsl(var(--surface-background) / <alpha-value>)',
          chat: 'hsl(var(--surface-chat) / <alpha-value>)',
          'chat-background':
            'hsl(var(--surface-chat-background) / <alpha-value>)',
          sidebar: 'hsl(var(--surface-sidebar) / <alpha-value>)',
          'sidebar-panel': 'hsl(var(--surface-sidebar-panel) / <alpha-value>)',
          'sidebar-button':
            'hsl(var(--surface-sidebar-button) / <alpha-value>)',
          'sidebar-button-hover':
            'hsl(var(--surface-sidebar-button-hover) / <alpha-value>)',
          settings: 'hsl(var(--surface-settings) / <alpha-value>)',
          input: 'hsl(var(--surface-input) / <alpha-value>)',
          thinking: 'hsl(var(--surface-thinking) / <alpha-value>)',
          'message-user': 'hsl(var(--surface-message-user) / <alpha-value>)',
          'message-assistant':
            'hsl(var(--surface-message-assistant) / <alpha-value>)',
          card: 'hsl(var(--surface-card) / <alpha-value>)',
        },
        content: {
          primary: 'hsl(var(--content-primary) / <alpha-value>)',
          secondary: 'hsl(var(--content-secondary) / <alpha-value>)',
          muted: 'hsl(var(--content-muted) / <alpha-value>)',
          inverse: 'hsl(var(--content-inverse) / <alpha-value>)',
        },
        gray: {
          50: 'hsl(var(--gray-50) / <alpha-value>)',
          100: 'hsl(var(--gray-100) / <alpha-value>)',
          200: 'hsl(var(--gray-200) / <alpha-value>)',
          300: 'hsl(var(--gray-300) / <alpha-value>)',
          400: 'hsl(var(--gray-400) / <alpha-value>)',
          500: 'hsl(var(--gray-500) / <alpha-value>)',
          600: 'hsl(var(--gray-600) / <alpha-value>)',
          700: 'hsl(var(--gray-700) / <alpha-value>)',
          800: 'hsl(var(--gray-800) / <alpha-value>)',
          900: 'hsl(var(--gray-900) / <alpha-value>)',
          950: 'hsl(var(--gray-950) / <alpha-value>)',
        },
        button: {
          'send-background':
            'hsl(var(--button-send-background) / <alpha-value>)',
          'send-foreground':
            'hsl(var(--button-send-foreground) / <alpha-value>)',
        },
        'border-subtle': 'hsl(var(--border-subtle) / <alpha-value>)',
        'border-strong': 'hsl(var(--border-strong) / <alpha-value>)',
        chart: {
          1: 'hsl(var(--chart-1))',
          2: 'hsl(var(--chart-2))',
          3: 'hsl(var(--chart-3))',
          4: 'hsl(var(--chart-4))',
          5: 'hsl(var(--chart-5))',
        },
      },
      keyframes: {
        scroll: {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'spring-horizontal': {
          '0%, 100%': { transform: 'translateX(0)' },
          '25%': { transform: 'translateX(3px)' },
          '75%': { transform: 'translateX(-3px)' },
        },
        // The Bunker panel's boundary around this chat's machine: drawn
        // once, then a faint copy of it breathes outward.
        'bunker-seal': {
          '0%': { strokeDashoffset: '1' },
          '100%': { strokeDashoffset: '0' },
        },
        'bunker-breathe': {
          '0%': { opacity: '0', transform: 'scale(1)' },
          '25%': { opacity: '0.45' },
          '100%': { opacity: '0', transform: 'scale(1.16)' },
        },
      },
      animation: {
        scroll: 'scroll 12s linear infinite',
        shimmer: 'shimmer 3s ease-in-out infinite',
        fadeIn: 'fadeIn 1s ease-in-out forwards',
        'stream-fade': 'fadeIn 400ms ease-out both',
        'spring-horizontal': 'spring-horizontal 0.5s ease-in-out infinite',
        'bunker-seal': 'bunker-seal 1.4s cubic-bezier(0.65, 0, 0.35, 1) both',
        'bunker-breathe': 'bunker-breathe 3.6s ease-out 1.4s infinite',
      },
    },
  },
  plugins: [
    require('@tailwindcss/typography'),
    require('@tailwindcss/container-queries'),
    require('tailwindcss-animate'),
  ],
}

// Add custom styles to base layer
const plugin = require('tailwindcss/plugin')
module.exports.plugins.push(
  plugin(function ({ addBase, addUtilities, e, theme }) {
    addBase({
      '*, ::before, ::after': { cornerShape: 'squircle' },
      ':where(input[type="radio"], [class~="cl-avatarBox"], [class~="cl-avatarImage"], [class~="cl-spinner"])':
        {
          cornerShape: 'round',
        },
    })
    addUtilities(
      Object.fromEntries(
        Object.keys(theme('borderRadius')).map((name) => [
          name === 'DEFAULT' ? '.rounded' : `.rounded-${e(name)}`,
          { cornerShape: name === 'full' ? 'round' : 'squircle' },
        ]),
      ),
    )
  }),
  plugin(function ({ addUtilities }) {
    addUtilities({
      '.no-scrollbar': {
        '-ms-overflow-style': 'none',
        'scrollbar-width': 'none',
        '&::-webkit-scrollbar': {
          display: 'none',
        },
      },
    })
  }),
  // A mouse or trackpad, where a keyboard is likely at hand too; touch
  // screens have neither, so their keyboard shortcut hints are hidden.
  plugin(function ({ addVariant }) {
    addVariant('pointer-fine', '@media (hover: hover) and (pointer: fine)')
  }),
)
