/**
 * The options table, and the source the markdown mirror and the API docs share.
 *
 * `[prop, type, default, description]`. Kept out of the page so `/index.md`
 * can render the same list the table shows, with no second copy to drift.
 */
export const sweepOptions: [string, string, string, string][] = [
  [
    "palette",
    "PaletteName | PaletteInput",
    "'spectrum'",
    "Preset (spectrum, prism, berry, lagoon, citrus, azure, ember), custom {a, b, c, d} cosine fit, or brand CSS colors and var(--brand), read each sweep.",
  ],
  [
    "direction",
    "'ltr' | 'rtl' | 'ttb' | 'btt' | 'origin'",
    "'ltr'",
    "Axis the band travels. Match the direction of the move. origin starts at origin and runs through the middle.",
  ],
  [
    "origin",
    "[number, number]",
    "[0.5, 0.5]",
    "Start point for direction origin, as fractions of the screen from the top left.",
  ],
  ["easing", "EasingName | (p) => number", "'ease'", "Built-in curve, or your own function."],
  ["sweepMs", "number", "1100", "Time for the band to cross the screen."],
  ["outroMs", "number", "220", "Fade after the band has crossed."],
  [
    "midpoint",
    "number",
    "0.56",
    "Progress point where onMidpoint fires. In covered mode it splits cover and reveal; masked reveal runs the router commit during snapshot preparation.",
  ],
  ["peakAlpha", "number", "1", "Ceiling for the band opacity, 0 to 1.5."],
  ["bandTight", "number", "14", "Focus of the band. Lower reads wider and softer."],
  ["brightness", "number", "1", "RGB multiplier. Try 0.85 on dark pages."],
  ["swellAmount", "number", "0.55", "Depth and iridescent swell on top of the flat band, 0 to 1."],
  ["waveAmount", "number", "0", "Edge wobble, 0 to 2. Off by default."],
  ["rippleAmount", "number", "1", "Ripple texture, 0 to 2."],
  ["waveSpeed", "number", "1", "Shader motion speed, 0 to 3."],
  [
    "feather",
    "number | 'auto'",
    "'auto'",
    "Edge fade in CSS px. Auto uses up to 24 px inside containers and turns off for full-screen canvases. 0 disables it. Change it later with setFeather().",
  ],
  [
    "curve",
    "number",
    "0",
    "How far the band's ends trail its middle, as a share of travel. Set on createShader or shaderFactory.",
  ],
  [
    "span",
    "number",
    "1",
    "Share of the cross axis the band covers, centered. Set on createShader or shaderFactory.",
  ],
  [
    "center",
    "number",
    "0.5",
    "Where curve and span center on the cross axis. Set on createShader or shaderFactory.",
  ],
];
