

const VERSION = "2026-09-27.1";
const STYLE_ID = "jack-chart-ui";
const css = `
.jack-chart.jack-chart {
  --jc-accent: var(--interactive-accent, #864ffe);
  --jc-muted: var(--text-muted, #73737c);
  --jc-border: var(--background-modifier-border, #dedee3);
  box-sizing:border-box; min-width:0; max-width:100%; padding:14px 16px;
  border:1px solid var(--jc-border); border-radius:12px;
  background:var(--background-primary); box-shadow:none;
  font-family:var(--font-interface); font-variant-numeric:tabular-nums;
  container-type:inline-size;
}
.jack-chart .jc-header { display:flex; align-items:flex-start; justify-content:space-between; gap:8px 16px; margin:0 0 8px; }
.jack-chart .jc-heading { min-width:0; }
.jack-chart .jc-title.jc-title { margin:0; padding:0; border:0; color:var(--text-normal); font:600 14px/1.35 var(--font-interface); letter-spacing:-.015em; text-transform:none; }
.jack-chart .jc-description.jc-description { margin:3px 0 0; color:var(--jc-muted); font:400 11px/1.45 var(--font-interface); overflow-wrap:anywhere; }
.jack-chart .jc-metric { flex:0 0 auto; text-align:right; color:var(--text-normal); font-size:21px; font-weight:650; line-height:1.15; letter-spacing:-.035em; }
.jack-chart .jc-metric small { display:block; margin-top:3px; color:var(--jc-muted); font-size:10px; font-weight:400; letter-spacing:0; }
.jack-chart .jc-legend.jc-legend { display:flex; align-items:center; flex-wrap:wrap; gap:5px 14px; margin:0 0 6px; padding:0; color:var(--jc-muted); font-size:11px; line-height:1.3; }
.jack-chart .jc-legend:empty { display:none; }
.jack-chart .jc-legend-item { display:inline-flex; align-items:center; gap:5px; }
.jack-chart .jc-swatch { display:inline-block; width:7px; height:7px; border-radius:2px; background:var(--jc-accent); }
.jack-chart .jc-swatch.is-line { width:14px; height:0; border-top:2px solid var(--text-warning); border-radius:0; background:none; }
.jack-chart .jc-plot.jc-plot { position:relative; width:100%; max-width:100%; min-width:0; height:188px; block-size:188px; min-height:0; margin:0; overflow:hidden; }
.jack-chart .jc-plot.jc-auto { height:auto; block-size:auto; overflow:visible; }
.jc-canvas.jc-canvas { position:relative; min-width:0; max-width:100%; }
.jc-canvas canvas { display:block; max-width:100%; }
.jack-chart .jc-readout.jc-readout { display:flex; flex-wrap:wrap; align-items:baseline; gap:3px 8px; min-height:0; min-block-size:0; margin:6px 0 0; padding:8px 0 0; border:0; border-top:1px solid var(--jc-border); border-radius:0; background:none; color:var(--jc-muted); font-size:11px; line-height:1.4; }
.jack-chart .jc-readout .jc-value { color:var(--text-normal); font-size:12px; font-weight:600; }
.jack-chart .jc-readout .jc-detail { min-width:0; margin-inline-start:auto; color:var(--jc-muted); font-size:11px; white-space:normal; text-align:end; overflow-wrap:anywhere; }
.jack-chart .jc-days { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:3px; margin-top:3px; }
.jack-chart .jc-day { height:auto; min-width:0; min-height:34px; padding:4px 0; display:flex; flex-direction:column; align-items:center; gap:2px; border:0; border-radius:5px; box-shadow:none; background:transparent; color:var(--jc-muted); font:400 10px/1.2 var(--font-interface); cursor:pointer; }
.jack-chart .jc-day strong { color:var(--text-normal); font-size:11px; font-weight:550; }
.jack-chart .jc-day[aria-pressed="true"] { background:color-mix(in srgb,var(--jc-accent) 10%,transparent); color:var(--jc-accent); }
.jack-chart .jc-day[aria-pressed="true"] strong { color:var(--jc-accent); }
.jack-chart .jc-day:hover { background:var(--background-modifier-hover); }
.jack-chart :is(button,select,input):focus-visible { outline:2px solid var(--jc-accent); outline-offset:2px; }
.jack-chart .jc-status { color:var(--jc-muted); padding:16px 0; font-size:12px; }
.jack-chart .wc-axis-label { fill:var(--jc-muted); font-size:10px; }
.jack-chart :is(.wc-grid-line,.pwr-grid-line) { stroke:color-mix(in srgb,var(--jc-border) 60%,transparent); stroke-width:1; }
.jack-chart :is(.wc-bar,.pwr-duration-bar):not(.is-missing) { fill:color-mix(in srgb,var(--jc-accent) 72%,transparent); }
.jack-chart :is(.wc-bar.is-active,.pwr-duration-bar.is-selected):not(.is-missing) { fill:var(--jc-accent); }
.jack-chart .wc-chart-svg.is-ready :is(.wc-bar,.wc-step-path,.wc-step-dot) { animation:none; }
.jack-chart .jc-controls { display:flex; flex-wrap:wrap; gap:6px 12px; margin:0 0 10px; padding:0; border:0; background:none; }
.jack-chart .jc-controls > label { flex:1 1 90px; min-width:0; gap:3px; font-size:10px; color:var(--jc-muted); }
.jack-chart .jc-controls :is(select,input) { max-width:100%; min-height:30px; font-size:11px; }
.jack-chart .jc-controls input[type="range"] { width:100%; }
@container (max-width:420px) {
  .jack-chart .jc-header { gap:8px; }
  .jack-chart .jc-metric { font-size:19px; }
  .jack-chart .jc-readout .jc-detail { flex-basis:100%; margin-inline-start:0; text-align:start; }
  .jack-chart .jc-day { min-height:44px; }
  .jack-chart .jc-controls :is(select,input) { min-height:44px; }
}
`;

function install(doc = document) {
  let style = doc.getElementById(STYLE_ID);
  if (style?.dataset.version === VERSION) return;
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.appendChild(style);
  }
  style.dataset.version = VERSION;
  style.textContent = css;
}

// Canvas cannot resolve var() or hsl(...calc(...)) strings itself. Resolve the
// actual CSS color, never an unrelated legacy --interactive-accent-rgb token.
function color(element, token, fallback) {
  const doc = element.ownerDocument;
  const probe = doc.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  probe.style.color = `var(${token}, ${fallback})`;
  element.appendChild(probe);
  const value = doc.defaultView.getComputedStyle(probe).color;
  probe.remove();
  return value || fallback;
}
function alpha(value, opacity) {
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/u.exec(value);
  return rgb ? `rgba(${rgb[1]},${rgb[2]},${rgb[3]},${opacity})` : value;
}
// Palette tokens resolved per theme() call. Profiling (2026-09-27) showed one
// probe + getComputedStyle per token per chart per redraw forcing a style
// recalculation each time (~300 ms opening a weekly note). theme() now
// resolves every token in one batched pass and reuses the palette briefly, so
// a render pass that draws several charts shares one resolution. The cache
// key is the body's theme classes + inline accent style, so switching light/
// dark or accent colour re-resolves immediately.
const PALETTE_TOKENS = [
  ["accent", "--interactive-accent", "#864ffe"],
  ["warning", "--text-warning", "#cb7808"],
  ["text", "--text-normal", "#292930"],
  ["muted", "--text-muted", "#73737c"],
  ["border", "--background-modifier-border", "#dedee3"],
  ["surface", "--background-primary", "#ffffff"]
];
const PALETTE_TTL = 1500;
let paletteCache = null;
function resolvePalette(element) {
  const doc = element.ownerDocument;
  const probes = PALETTE_TOKENS.map(([, token, fallback]) => {
    const probe = doc.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
    probe.style.color = `var(${token}, ${fallback})`;
    element.appendChild(probe);
    return probe;
  });
  const view = doc.defaultView;
  const palette = { font: view.getComputedStyle(element).fontFamily };
  // All reads after all writes: one style recalculation for the whole palette.
  PALETTE_TOKENS.forEach(([key, , fallback], index) => { palette[key] = view.getComputedStyle(probes[index]).color || fallback; });
  probes.forEach(probe => probe.remove());
  return palette;
}
function theme(element) {
  const body = element.ownerDocument.body;
  const key = `${body.className}|${body.getAttribute("style") ?? ""}`;
  const now = Date.now();
  if (paletteCache && paletteCache.key === key && now - paletteCache.at < PALETTE_TTL) return paletteCache.palette;
  const palette = resolvePalette(element);
  paletteCache = { key, at: now, palette };
  return palette;
}

function configure(config, palette, { width = 640, recolor = false } = {}) {
  const options = config.options || {};
  const plugins = options.plugins || {};
  const font = { family: palette.font, size: 11 };
  const scales = Object.fromEntries(Object.entries(options.scales || { x: {}, y: {} }).map(([key, scale]) => {
    const horizontal = scale.axis === "x" || key === "x" || scale.position === "bottom" || scale.position === "top";
    return [key, {
      ...scale,
      border: { ...scale.border, display: false },
      grid: { ...scale.grid, color: alpha(palette.border, .55), drawTicks: false, ...(horizontal ? { display: false } : {}) },
      ticks: { ...scale.ticks, color: palette.muted, padding: 7, maxTicksLimit: scale.ticks?.maxTicksLimit ?? (horizontal ? (width < 480 ? 6 : 10) : 4), maxRotation: 0, font: { ...scale.ticks?.font, ...font } },
      title: { ...scale.title, color: palette.muted, font: { ...font, size: 10 }, padding: 3 }
    }];
  }));
  return {
    ...config,
    data: { ...config.data, datasets: (config.data?.datasets || []).map((dataset, index) => {
      const bar = (dataset.type || config.type) === "bar";
      const tint = index === 0 ? palette.accent : palette.warning;
      return {
        ...dataset,
        ...(recolor ? { borderColor: tint, backgroundColor: alpha(tint, bar ? .78 : .09), pointBackgroundColor: tint } : {}),
        borderWidth: bar ? 0 : Math.min(Number(dataset.borderWidth) || 2, 2),
        ...(bar ? { borderRadius: 3, maxBarThickness: 36, categoryPercentage: .72, barPercentage: .86 } : { pointRadius: dataset.pointRadius === 0 ? 0 : Math.min(Number(dataset.pointRadius) || 2, 2), pointHoverRadius: 4 })
      };
    }) },
    options: {
      ...options,
      responsive: true, maintainAspectRatio: false, animation: false,
      devicePixelRatio: Math.min(globalThis.devicePixelRatio || 1, 2), resizeDelay: 80,
      color: palette.muted, font,
      layout: { ...options.layout, padding: { top: 8, right: 3, bottom: 0, left: 0, ...options.layout?.padding } },
      plugins: {
        ...plugins,
        legend: { ...plugins.legend, position: "top", align: "end", labels: { ...plugins.legend?.labels, color: palette.muted, usePointStyle: true, pointStyle: "circle", boxWidth: 6, boxHeight: 6, padding: 12, font } },
        tooltip: { ...plugins.tooltip, backgroundColor: palette.surface, titleColor: palette.text, bodyColor: palette.text, borderColor: palette.border, borderWidth: 1, padding: 9, cornerRadius: 6, titleFont: font, bodyFont: font }
      },
      scales
    }
  };
}
function render(config, host, renderer, settings) {
  install(host.ownerDocument);
  host.classList.add("jc-canvas");
  const result = renderer(configure(config, theme(host), { width: host.clientWidth, ...settings }), host);
  const canvas = host.querySelector("canvas");
  if (canvas) {
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", (config.data?.datasets || []).map(d => d.label).filter(Boolean).join(" and ") + " chart");
  }
  return result;
}
function adopt(element, className = "jack-chart") {
  install(element.ownerDocument);
  element.classList.add(...className.split(" "));
  return element;
}
function card(parent, { title, description = "", metric = "", metricLabel = "", className = "" }) {
  install(parent.ownerDocument);
  const element = parent.createDiv({ cls: `jack-chart ${className}`.trim() });
  const header = element.createDiv({ cls: "jc-header" });
  const heading = header.createDiv({ cls: "jc-heading" });
  heading.createEl("h4", { cls: "jc-title", text: title });
  if (description) heading.createEl("p", { cls: "jc-description", text: description });
  if (metric) {
    const stat = header.createDiv({ cls: "jc-metric", text: metric });
    if (metricLabel) stat.createEl("small", { text: metricLabel });
  }
  const legend = element.createDiv({ cls: "jc-legend", attr: { "aria-label": "Chart legend" } });
  const host = element.createDiv({ cls: "jc-plot" });
  const readout = element.createDiv({ cls: "jc-readout", attr: { "aria-live": "polite", "aria-atomic": "true" } });
  const readoutDay = readout.createSpan({ cls: "jc-day-label" });
  const readoutValue = readout.createEl("strong", { cls: "jc-value" });
  const readoutDetail = readout.createSpan({ cls: "jc-detail" });
  return { element, header, host, legend, readout, readoutDay, readoutValue, readoutDetail };
}
function legend(parent, items) {
  items.forEach(({ label, line = false }) => {
    const item = parent.createSpan({ cls: "jc-legend-item" });
    item.createSpan({ cls: `jc-swatch${line ? " is-line" : ""}` });
    item.createSpan({ text: label });
  });
}

module.exports = { VERSION, install, theme, alpha, configure, render, adopt, card, legend };
