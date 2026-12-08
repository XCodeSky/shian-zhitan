// 食安智探 · 沿用失物招领原版 Natural Earth 点阵大地球，配色统一为莱茵暖灰纸面 + 深墨 + 暖杏金

const SVG_NS = "http://www.w3.org/2000/svg";
const DEG = Math.PI / 180;
const CENTER = 340;
const RADIUS = 228;
const TILT = 25 * DEG;
const INITIAL_LONGITUDE = 116 * DEG;
const ROTATION_SPEED = 2 * DEG;
const SURFACE_STEP = 0.08 * DEG;

// 莱茵暖灰纸面配色：深墨陆地、暖灰海洋、暖杏金信号
const INK_LIGHT = "#6c6960";
const INK_MID = "#48463f";
const INK_DARK = "#2c2b26";
const INK_DEEP = "#171713";
const OCEAN_1 = "#b8b3a8";
const OCEAN_2 = "#a7a297";
const OCEAN_3 = "#969185";
const OCEAN_4 = "#858074";
const LIMB = "#7c786e";
const SIGNAL = "#ed821b";
const SIGNAL_CORE = "#ffba6b";

// 原版 Natural Earth 1:110m 球面等距陆地掩码（与失物招领入口完全一致）
const LAND_MASK =
  "v//n+R8f/z/4wf8fAID//wMAAMD9DwAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAABAAAAAAAAAAAwAAAAAAAAAAAAwAEAAAAAAIAAAAAwAAAAAAAABAIAAIADAAAAAAAAgAAAAOABAAAAAADAgQAAAAAfAAAOAABwfAAAAADgDwCABwAA+D8AAAAAgD8AAD4AAMD/AwAAAAD8AwDwZwAA+D8AAAAAAPwHAPBjAADwPwAAAAAA/A8A8M8AAIA/AAEAAAD4fwCA/wkAAHACAAAAAMD/BwDwHwAAAAAAAAAAAPD/AwD8BwAAgEAAAAAAAPz/AQD+AQAAABwAAAAAAPx/AAD/AwDAlgwAAAAAAP4HAID/AwBgBwAAAAAAAPgPAAD/DwBgDAAAAAAAAPwBAO//DwAAAAAAAAAAgH0AgP//DzAIEAAAAAAAEAAA+P9/AAINAAAAAAAABwAA//8/YOARAAAAAACPAAD4/++Dw0MAAAAAACYCAPD/34/fBwAAAACAAwAA+P/34f8PAAAAAPgAAAD+f+///wEAAADgbwAA+P/v//8BAAAA8H8AAPiA//9/AgAAgP8HAAAD/v//EAAAgP8PAGDQ7/+fCAAA+P8AgNPQ//8DAADw/wEA7uz//wUAgP9fAPz///8DAID/PwD+//9/AAD/ewDw//8/AoR/DkD6//8I7B8BwPz/f8H/gQD9///7v9y4///znxyM/x/4HIBfAOcADkBPAIAGAAAA";

type Vec3 = { x: number; y: number; z: number };
type Projected = { x: number; y: number; depth: number };

function spherical(latitude: number, longitude: number): Vec3 {
  const lat = latitude * DEG;
  const lon = longitude * DEG;
  return {
    x: Math.cos(lat) * Math.sin(lon),
    y: Math.sin(lat),
    z: Math.cos(lat) * Math.cos(lon),
  };
}

const stations = [
  { lat: 30.27, lon: 120.15, color: SIGNAL, primary: true },
  { lat: 39.9, lon: 116.41 },
  { lat: 22.54, lon: 114.06 },
  { lat: 35.68, lon: 139.69, color: INK_DEEP },
  { lat: 1.35, lon: 103.82 },
  { lat: 12.97, lon: 77.59 },
  { lat: 25.2, lon: 55.27, color: SIGNAL },
  { lat: 51.51, lon: -0.13, color: INK_DEEP },
  { lat: -33.87, lon: 151.21, color: INK_DEEP },
  { lat: 37.77, lon: -122.42 },
  { lat: 40.71, lon: -74.01, color: SIGNAL },
  { lat: -23.55, lon: -46.63 },
  { lat: -26.2, lon: 28.05 },
  { lat: 52.52, lon: 13.4 },
].map(({ lat, lon, ...station }) => ({ ...station, point: spherical(lat, lon) }));

const connections: [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [0, 5],
  [0, 8],
  [2, 4],
  [3, 9],
  [4, 6],
  [5, 6],
  [6, 7],
  [6, 12],
  [7, 10],
  [7, 13],
  [9, 10],
  [10, 11],
];

function readSurfacePoints() {
  const mask = atob(LAND_MASK);
  const points: (Vec3 & { land: boolean })[] = [];
  let bit = 0;
  for (let latitude = -87, row = 0; latitude <= 87; latitude += 3, row++) {
    const columns = Math.max(1, Math.round(120 * Math.cos(latitude * DEG)));
    for (let column = 0; column < columns; column++, bit++) {
      const longitude = -180 + ((column + (row % 2) / 2) * 360) / columns;
      const land = Boolean(mask.charCodeAt(bit >> 3) & (1 << (bit & 7)));
      points.push({ ...spherical(latitude, longitude), land });
    }
  }
  return points;
}

function append<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  name: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  parent.append(el);
  return el;
}

function pair(x: number, y: number) {
  return `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;
}

function dot(x: number, y: number) {
  return `M${pair(x, y)}h.01`;
}

function dotPath(parent: Element, color: string, diameter: number, opacity: number) {
  return append(parent, "path", {
    fill: "none",
    stroke: color,
    "stroke-width": diameter,
    "stroke-opacity": opacity,
    "stroke-linecap": "round",
  });
}

function dottedOrbit(
  parent: Element,
  rx: number,
  ry: number,
  rotation: number,
  spacing: number,
  diameter: number,
  opacity: number,
  color = LIMB,
) {
  const path = dotPath(parent, color, diameter, opacity);
  const parts: string[] = [];
  for (let angle = 0; angle < 360; angle += spacing) {
    parts.push(dot(CENTER + rx * Math.cos(angle * DEG), CENTER + ry * Math.sin(angle * DEG)));
  }
  path.setAttribute("transform", `rotate(${rotation} ${CENTER} ${CENTER})`);
  path.setAttribute("d", parts.join(""));
}

function buildArc(from: Vec3, to: Vec3): Vec3[] {
  const angular = Math.acos(Math.min(1, Math.max(-1, from.x * to.x + from.y * to.y + from.z * to.z)));
  const divisor = Math.sin(angular) || 1;
  const height = Math.min(0.28, 0.065 + angular * 0.12);
  return Array.from({ length: 33 }, (_, i) => {
    const f = i / 32;
    const loft = 1 + height * Math.sin(f * Math.PI);
    const a = (loft * Math.sin((1 - f) * angular)) / divisor;
    const b = (loft * Math.sin(f * angular)) / divisor;
    return { x: from.x * a + to.x * b, y: from.y * a + to.y * b, z: from.z * a + to.z * b };
  });
}

export type SphereControl = {
  stop: () => void;
  wake: () => void;
};

export function mountEntrySphere(
  svg: SVGSVGElement,
  { reducedMotion = false, isPaused = () => false }: { reducedMotion?: boolean; isPaused?: () => boolean } = {},
): SphereControl {
  svg.replaceChildren();

  const atmosphere = append(svg, "g", { "pointer-events": "none" });
  dottedOrbit(atmosphere, 249, 249, 0, 4.5, 1.3, 0.34, LIMB);
  dottedOrbit(atmosphere, 276, 174, -29, 4, 1.35, 0.3, LIMB);
  dottedOrbit(atmosphere, RADIUS + 1.6, RADIUS + 1.6, 0, 2, 1.35, 0.52, INK_LIGHT);
  for (const angle of [12, 142, 238, 312]) {
    append(atmosphere, "circle", {
      cx: CENTER + 249 * Math.cos(angle * DEG),
      cy: CENTER + 249 * Math.sin(angle * DEG),
      r: angle === 312 ? 2.4 : 1.7,
      fill: angle === 312 ? SIGNAL : INK_MID,
      "fill-opacity": 0.85,
    });
  }

  const surface = append(svg, "g", { "pointer-events": "none" });
  const ocean = [
    dotPath(surface, OCEAN_1, 1.15, 0.32),
    dotPath(surface, OCEAN_2, 1.35, 0.4),
    dotPath(surface, OCEAN_3, 1.55, 0.46),
    dotPath(surface, OCEAN_4, 1.75, 0.52),
  ];
  const land = [
    dotPath(surface, INK_LIGHT, 1.6, 0.55),
    dotPath(surface, INK_MID, 2.0, 0.74),
    dotPath(surface, INK_DARK, 2.4, 0.88),
    dotPath(surface, INK_DEEP, 2.75, 0.96),
  ];

  const network = append(svg, "g", { "pointer-events": "none", fill: "none" });
  const routeGroup = append(network, "g", {});
  const stationGroup = append(network, "g", {});
  const hitArea = append(svg, "circle", {
    cx: CENTER,
    cy: CENTER,
    r: RADIUS + 6,
    fill: "transparent",
    "aria-hidden": "true",
  });

  const surfacePoints = readSurfacePoints();
  const tiltSin = Math.sin(TILT);
  const tiltCos = Math.cos(TILT);
  let spinSin = 0;
  let spinCos = 1;

  const setSpin = (angle: number) => {
    spinSin = Math.sin(angle);
    spinCos = Math.cos(angle);
  };
  const project = (pt: Vec3, out: Projected) => {
    const rz = pt.z * spinCos - pt.x * spinSin;
    out.x = CENTER + RADIUS * (pt.x * spinCos + pt.z * spinSin);
    out.y = CENTER - RADIUS * (pt.y * tiltCos - rz * tiltSin);
    out.depth = rz * tiltCos + pt.y * tiltSin;
  };
  const sphereVisible = (pt: Projected) =>
    pt.depth >= 0 || (pt.x - CENTER) ** 2 + (pt.y - CENTER) ** 2 > RADIUS ** 2;

  const stationGraphics = stations.map((st) => {
    const color = st.color || INK_MID;
    const marker = append(stationGroup, "g", {});
    const halo = append(marker, "g", { opacity: 0.55 });
    append(marker, "circle", {
      r: st.primary ? 2.9 : 1.9,
      fill: st.primary ? SIGNAL : color,
    });
    const gap = st.primary ? 45 : 90;
    const r = st.primary ? 10 : 5.5;
    for (let a = 0; a < 360; a += gap) {
      append(halo, "circle", {
        cx: r * Math.cos(a * DEG),
        cy: r * Math.sin(a * DEG),
        r: st.primary ? 1.15 : 0.65,
        fill: color,
      });
    }
    return { marker, halo, primary: Boolean(st.primary) };
  });

  const routes = connections.map(([from, to], idx) => {
    const arc = buildArc(stations[from].point, stations[to].point);
    const isSignal = from === 0 || idx % 3 === 0;
    const path = dotPath(routeGroup, isSignal ? SIGNAL : INK_LIGHT, 1.3, isSignal ? 0.58 : 0.4);
    const pulse = append(routeGroup, "circle", {
      r: isSignal ? 2.35 : 1.8,
      fill: isSignal ? SIGNAL : SIGNAL_CORE,
    });
    return {
      arc,
      path,
      pulse,
      phase: (idx * 0.17) % 1,
      speed: 0.16 + (idx % 4) * 0.035,
    };
  });

  let longitude = INITIAL_LONGITUDE;
  let lastRenderedLon = Number.NaN;
  let velocity = 0;
  let dragging = false;
  let dragX = 0;
  let lastTime = performance.now();
  let signalClock = 0;
  let raf = 0;
  let stopped = false;

  const pos: Projected = { x: 0, y: 0, depth: 0 };
  const arcPos: Projected = { x: 0, y: 0, depth: 0 };

  const drawSurface = () => {
    setSpin(longitude);
    const oceanBuckets = [[], [], [], []] as string[][];
    const landBuckets = [[], [], [], []] as string[][];
    for (const pt of surfacePoints) {
      project(pt, pos);
      if (pos.depth <= -0.04) continue;
      const tier = Math.min(3, Math.max(0, Math.floor(((pos.depth + 0.04) / 1.04) * 4)));
      (pt.land ? landBuckets : oceanBuckets)[tier].push(dot(pos.x, pos.y));
    }
    for (let i = 0; i < 4; i++) {
      ocean[i].setAttribute("d", oceanBuckets[i].join(""));
      land[i].setAttribute("d", landBuckets[i].join(""));
    }

    for (let i = 0; i < stations.length; i++) {
      project(stations[i].point, pos);
      const visible = pos.depth > -0.05;
      stationGraphics[i].marker.setAttribute(
        "opacity",
        visible ? String(0.35 + Math.max(0, pos.depth) * 0.65) : "0",
      );
      if (visible) {
        stationGraphics[i].marker.setAttribute("transform", `translate(${pair(pos.x, pos.y)})`);
      }
    }

    for (const route of routes) {
      const segs: string[] = [];
      for (const pt of route.arc) {
        project(pt, arcPos);
        if (sphereVisible(arcPos)) segs.push(dot(arcPos.x, arcPos.y));
      }
      route.path.setAttribute("d", segs.join(""));
    }
    lastRenderedLon = longitude;
  };

  const drawSignals = () => {
    setSpin(longitude);
    for (const route of routes) {
      const rawT = (signalClock * route.speed + route.phase) % 1;
      const t = rawT < 0 ? rawT + 1 : rawT;
      const idx = t * (route.arc.length - 1);
      const lo = Math.max(0, Math.min(route.arc.length - 1, Math.floor(idx)));
      const hi = Math.min(route.arc.length - 1, lo + 1);
      const frac = idx - lo;
      const a = route.arc[lo];
      const b = route.arc[hi];
      project(
        {
          x: a.x + (b.x - a.x) * frac,
          y: a.y + (b.y - a.y) * frac,
          z: a.z + (b.z - a.z) * frac,
        },
        arcPos,
      );
      if (sphereVisible(arcPos)) {
        route.pulse.setAttribute("opacity", String(Math.sin(t * Math.PI) * 0.95));
        route.pulse.setAttribute("transform", `translate(${pair(arcPos.x, arcPos.y)})`);
      } else {
        route.pulse.setAttribute("opacity", "0");
      }
    }
  };

  const tick = (now: number) => {
    if (stopped) return;
    const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));
    lastTime = now;

    if (!isPaused() && !reducedMotion) {
      if (!dragging) {
        longitude += (ROTATION_SPEED + velocity) * dt;
        velocity *= Math.exp(-dt * 4.2);
        if (Math.abs(velocity) < 0.002) velocity = 0;
      }
      signalClock += dt;
    }

    if (Number.isNaN(lastRenderedLon) || Math.abs(longitude - lastRenderedLon) >= SURFACE_STEP) {
      drawSurface();
    }
    drawSignals();

    if (!reducedMotion && !isPaused()) {
      raf = requestAnimationFrame(tick);
    } else {
      raf = 0;
    }
  };

  const wake = () => {
    if (stopped || raf) return;
    lastTime = performance.now();
    raf = requestAnimationFrame(tick);
  };

  const onDown = (e: PointerEvent) => {
    dragging = true;
    dragX = e.clientX;
    velocity = 0;
    hitArea.setPointerCapture(e.pointerId);
    wake();
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragX;
    dragX = e.clientX;
    const delta = dx * 0.0068;
    longitude += delta;
    velocity = delta * 36;
    drawSurface();
    drawSignals();
  };
  const onUp = () => {
    dragging = false;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      longitude -= 12 * DEG;
      drawSurface();
      drawSignals();
    } else if (e.key === "ArrowRight") {
      longitude += 12 * DEG;
      drawSurface();
      drawSignals();
    } else if (e.key === "Home") {
      longitude = INITIAL_LONGITUDE;
      drawSurface();
      drawSignals();
    }
  };

  hitArea.style.cursor = "grab";
  hitArea.addEventListener("pointerdown", onDown);
  hitArea.addEventListener("pointermove", onMove);
  hitArea.addEventListener("pointerup", onUp);
  hitArea.addEventListener("pointercancel", onUp);
  svg.addEventListener("keydown", onKey);

  drawSurface();
  drawSignals();
  if (!reducedMotion) wake();

  return {
    wake,
    stop() {
      stopped = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      hitArea.removeEventListener("pointerdown", onDown);
      hitArea.removeEventListener("pointermove", onMove);
      hitArea.removeEventListener("pointerup", onUp);
      hitArea.removeEventListener("pointercancel", onUp);
      svg.removeEventListener("keydown", onKey);
    },
  };
}
