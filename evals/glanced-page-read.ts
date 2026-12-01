export const READ = `(() => {
  const shown = (el) => el.getClientRects().length > 0 && el.checkVisibility({ visibilityProperty: true });
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const srgb = (value) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = "transparent";
    pen.fillStyle = value;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  };
  if (document.activeElement && document.activeElement.blur) {
    try { document.activeElement.blur(); } catch (e) {}
  }
  const page = new Set([document.documentElement, document.body]);
  const borders = ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"];
  const probe = ["color", ...borders, "outline-color", "text-decoration-color", "text-emphasis-color", "fill", "stroke"];
  const readOf = (el) => (page.has(el) ? probe : [...probe, "background-color"]);
  let frame = null;
  let baselineDoc = null;
  let baselineView = null;
  try {
    frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:absolute;width:0;height:0;border:0;padding:0;visibility:hidden;";
    document.documentElement.appendChild(frame);
    baselineDoc = frame.contentDocument;
    baselineView = frame.contentWindow;
    if (document.compatMode === "CSS1Compat") {
      baselineDoc.open();
      baselineDoc.write("<!doctype html><html><head></head><body></body></html>");
      baselineDoc.close();
    }
    for (const scheme of document.querySelectorAll('meta[name="color-scheme" i]')) baselineDoc.head.appendChild(baselineDoc.importNode(scheme));
  } catch (e) {
    baselineDoc = null;
    baselineView = null;
  }
  const mirrors = new Map();
  const pair = (el, mirror) => {
    mirror.style.setProperty("color-scheme", getComputedStyle(el).getPropertyValue("color-scheme"));
    mirrors.set(el, mirror);
    return mirror;
  };
  const mirrorOf = (el) => {
    if (mirrors.has(el)) return mirrors.get(el);
    if (el === document.documentElement) return pair(el, baselineDoc.documentElement);
    if (el === document.head) return pair(el, baselineDoc.head);
    if (el === document.body) return pair(el, baselineDoc.body);
    const fresh = baselineDoc.createElementNS(el.namespaceURI, el.localName);
    const type = el.getAttribute("type");
    if (type !== null) fresh.setAttribute("type", type);
    if (el.localName === "a" && el.hasAttribute("href")) fresh.setAttribute("href", el.getAttribute("href"));
    mirrorOf(el.parentElement).appendChild(fresh);
    return pair(el, fresh);
  };
  const unstyledOf = (el) => {
    if (!baselineDoc || !baselineView) return null;
    try {
      return baselineView.getComputedStyle(mirrorOf(el));
    } catch (e) {
      return null;
    }
  };
  const paints = new Map();
  const add = (value) => {
    if (!paints.has(value)) paints.set(value, srgb(value));
  };
  for (const el of document.querySelectorAll("*")) {
    if (el === frame) continue;
    if (!shown(el)) continue;
    const computed = getComputedStyle(el);
    const unstyled = unstyledOf(el);
    const uaColour = unstyled !== null && computed.color === unstyled.color;
    for (const property of readOf(el)) {
      const value = computed.getPropertyValue(property);
      if (unstyled !== null && value === unstyled.getPropertyValue(property)) continue;
      if (uaColour && value === computed.color) continue;
      add(value);
    }
  }
  let text = "";
  try {
    text = document.body ? document.body.innerText : "";
  } catch (e) {}
  if (frame && frame.remove) {
    try { frame.remove(); } catch (e) {}
  }
  return { text, paints: [...paints.values()] };
})()`;
