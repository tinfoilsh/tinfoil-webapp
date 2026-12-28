// Runs in /preview/mermaid.html, a verified page on the app origin, framed
// with an opaque origin. Same protocol as the sandbox origin (see
// sandbox-frame.tsx): announce readiness with the nonce from the URL fragment
// until a run arrives, then render each run that follows in place.
const nonce = location.hash.slice(1)
let current = null
let seq = 0
let rendered = false
const post = (m) =>
  parent.postMessage({ ...m, instanceId: current.instanceId }, '*')

const announce = setInterval(
  () => parent.postMessage({ type: 'tinfoil-sandbox-ready', nonce }, '*'),
  250,
)
setTimeout(() => clearInterval(announce), 30_000)

const mermaidReady = import('/vendor/mermaid/mermaid.esm.min.mjs').then(
  (m) => m.default,
)

const flowchart = {
  htmlLabels: false,
  curve: 'rounded',
  nodeSpacing: 36,
  rankSpacing: 44,
  padding: 14,
}

const diagramTheme = ({ colors, isDarkMode }) => {
  const { background, surface, accent, text, line, series } = colors
  const fill = `color-mix(in srgb, ${accent} 15%, ${background})`
  const stroke = `color-mix(in srgb, ${accent} 35%, ${background})`
  return {
    theme: isDarkMode ? 'dark' : 'default',
    fontFamily: 'system-ui, sans-serif',
    themeVariables: {
      background,
      textColor: text,
      lineColor: line,
      defaultLinkColor: line,
      arrowheadColor: line,
      edgeLabelBackground: background,
      clusterBkg: surface,
      clusterBorder: stroke,
      actorTextColor: text,
      actorLineColor: line,
      signalColor: line,
      noteBkgColor: surface,
      noteBorderColor: stroke,
      noteTextColor: text,
      pieStrokeColor: background,
      pieOuterStrokeColor: background,
      pieSectionTextColor: text,
      pieLegendTextColor: text,
      pieTitleTextColor: text,
      ...Object.fromEntries(
        series.map((color, index) => [
          `pie${index + 1}`,
          `color-mix(in srgb, ${color} 50%, ${background})`,
        ]),
      ),
    },
    themeCSS: `
      .node .label-container, .actor {
        fill: ${fill};
        stroke: ${stroke};
      }
      .node rect.label-container:not([rx]), rect.actor, .cluster rect {
        rx: 14px;
        ry: 14px;
      }
      .node .label text, .actor > tspan {
        fill: color-mix(in srgb, ${accent} 65%, ${text});
      }
      .node .label tspan[font-weight="normal"], .actor > tspan {
        font-weight: 500;
      }
    `,
  }
}

const report = () =>
  rendered &&
  post({
    type: 'mermaid-preview-height',
    height: Math.ceil(document.body.getBoundingClientRect().height),
  })
new ResizeObserver(report).observe(document.body)

function reportImage() {
  const image = document.body.querySelector('svg')?.cloneNode(true)
  const bounds = image?.viewBox.baseVal
  if (!bounds?.width || !bounds.height) return
  image.style.removeProperty('max-width')
  image.setAttribute('width', bounds.width)
  image.setAttribute('height', bounds.height)
  post({
    type: 'mermaid-preview-image',
    svg: new XMLSerializer().serializeToString(image),
  })
}

window.addEventListener('message', async (event) => {
  const run = event.data
  if (event.source !== window.parent) return
  if (run?.type !== 'tinfoil-sandbox-run' || run.kind !== 'mermaid') return
  clearInterval(announce)
  current = run
  const mine = ++seq
  rendered = false
  document.documentElement.style.colorScheme = run.isDarkMode ? 'dark' : 'light'
  try {
    const mermaid = await mermaidReady
    if (mine !== seq) return
    mermaid.initialize({
      startOnLoad: false,
      ...diagramTheme(run),
      securityLevel: 'strict',
      // Labels as SVG text rather than <foreignObject>, as before.
      htmlLabels: false,
      flowchart,
      class: { htmlLabels: false },
    })
    const { svg } = await mermaid.render('diagram' + mine, String(run.code))
    if (mine !== seq) return
    // Replace only now, so a re-render never flashes an empty frame.
    document.body.innerHTML = svg
    rendered = true
    report()
    reportImage()
  } catch (e) {
    if (mine === seq)
      post({
        type: 'mermaid-preview-error',
        message: (e && e.message) || String(e),
      })
  }
})
