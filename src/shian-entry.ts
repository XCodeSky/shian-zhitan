// 食安智探 · 仿大地球点阵分子球体开头动画（位于「拍照识图与配料表解读」界面之前）

import "./shian-tokens.css";
import "./shian-entry.css";
import { mountEntrySphere, type SphereControl } from "./shian-entry-sphere";

type EntryHandlers = {
  onEnterWorkbench: () => void;
  onEnterArchive: () => void;
  /** 进入三维档案前调用：返回 false 时（三维档案载入失败）留在首页，不播放退场。 */
  prepareArchive?: () => Promise<boolean>;
  onOpenExpiry?: (trigger?: HTMLElement) => void;
  /** 首页真正隐藏（淡出结束）时调用。 */
  onHidden?: () => void;
};

const FLIGHT_PROPS = [
  "--flight-x",
  "--flight-y",
  "--flight-width",
  "--flight-scale-from",
  "--flight-scale-to",
  "--flight-travel",
  "--flight-opacity",
] as const;

export class ShianSphereEntry {
  readonly root: HTMLElement;
  private sphereWrap: HTMLElement;
  private graphic: SVGSVGElement;
  private pauseBtn: HTMLButtonElement;
  private sphereControl?: SphereControl;
  private exiting = false;
  private preparing = false;
  private archiveStatus!: HTMLElement;

  constructor(viewport: HTMLElement, private handlers: EntryHandlers) {
    this.root = document.createElement("section");
    this.root.className = "shian-entry";
    this.root.id = "shian-sphere-entry";
    this.root.setAttribute("role", "dialog");
    this.root.setAttribute("aria-modal", "true");
    this.root.setAttribute("aria-label", "进入食安智探系统");
    this.root.innerHTML = `
      <div class="se-background" aria-hidden="true">
        <svg class="se-board" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" focusable="false">
          <defs>
            <linearGradient id="se-trace-color" x2="1" y2=".82" gradientUnits="objectBoundingBox">
              <stop stop-color="#8b867a"/>
              <stop offset=".55" stop-color="#171713"/>
              <stop offset="1" stop-color="#ed821b"/>
            </linearGradient>
            <g id="se-trace-paths">
              <path id="se-trace-a" d="M-30 182H162l56 56h147l36 36h54 M-30 209H151l44 44h93 M48 0v96l64 64h138l71 71h61"/>
              <path id="se-trace-b" d="M888 0v96l50 50h132l46 46h128l86 86h137 M1074 0v60l39 39h127l47 47h119 M1450 358h-138l-51-51h-108"/>
              <path id="se-trace-c" d="M-30 636H128l49-49h146 M-30 747h181l43-43h140l73-73h175 M86 902v-42l49-49h144l47-47h106"/>
              <path id="se-trace-d" d="M1460 544h-115l-79 79h-116l-43 43h-85 M1460 643h-109l-101 101h-138l-61 61h-117 M813 902v-63l55-55h61"/>
            </g>
            <g id="se-trace-pads">
              <g id="se-pads-a"><circle cx="455" cy="274" r="4"/><circle cx="288" cy="253" r="4"/><circle cx="382" cy="231" r="4"/></g>
              <g id="se-pads-b"><circle cx="1153" cy="307" r="4"/><circle cx="1406" cy="146" r="4"/></g>
              <g id="se-pads-c"><circle cx="323" cy="587" r="4"/><circle cx="582" cy="631" r="4"/><circle cx="432" cy="764" r="4"/></g>
              <g id="se-pads-d"><circle cx="1022" cy="666" r="4"/><circle cx="934" cy="805" r="4"/><circle cx="929" cy="784" r="4"/></g>
            </g>
          </defs>
          <g class="se-trace-base"><use href="#se-trace-paths"/><use href="#se-trace-pads"/></g>
          <g class="se-trace-lights">
            <use href="#se-trace-a"/><use href="#se-pads-a"/>
            <use href="#se-trace-b"/><use href="#se-pads-b"/>
            <use href="#se-trace-d"/><use href="#se-pads-d"/>
            <use href="#se-trace-c"/><use href="#se-pads-c"/>
          </g>
          <g class="se-trace-stream">
            <path pathLength="1" d="M-30 209H151l44 44h93 M1074 0v60l39 39h127l47 47h119 M-30 747h181l43-43h140l73-73h175 M1460 643h-109l-101 101h-138l-61 61h-117"/>
          </g>
        </svg>
        <div class="se-grid"></div>
      </div>

      <div class="se-wrap">
        <header class="se-top">
          <div class="se-brand">
            <div class="se-school">
              <span class="se-school-cn">浙江农林大学</span>
              <span class="se-school-en">ZHEJIANG A&amp;F UNIVERSITY</span>
            </div>
          </div>
          <div class="se-top-right">
            <a class="se-main-site-btn" href="https://site-of-nobody.top" target="_blank" rel="noopener noreferrer">前往主站<span aria-hidden="true">↗</span></a>
          </div>
        </header>

        <div class="se-stage">
          <div class="se-visual">
            <div class="se-aura" aria-hidden="true"></div>
            <div class="se-sphere">
              <svg id="se-sphere-svg" viewBox="0 0 680 680" role="img" aria-label="食安分子与溯源点阵球体" tabindex="0"></svg>
            </div>
            <div class="se-connector" aria-hidden="true">
              <svg viewBox="0 0 44 16" focusable="false"><path d="M0 .5 12 12.5H40"/><circle cx="40" cy="12.5" r="1.8"/></svg>
            </div>
          </div>

          <section class="se-panel" aria-labelledby="se-title">
            <div class="se-title-stack">
              <h1 class="se-title-cn" id="se-title">食安智探</h1>
              <span class="se-title-en">SHIAN ZHITAN</span>
            </div>
            <p class="se-desc">拍下包装上的配料表和营养表，在本机核对过敏原、糖与甜味剂、添加剂和实际摄入量。照片不上传。</p>
            <div class="se-choices">
              <div class="se-primary-row">
                <button type="button" class="se-choice se-choice--primary" data-se-enter="workbench">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M20 7V5a1 1 0 0 0-1-1h-2M4 17v2a1 1 0 0 0 1 1h2M20 17v2a1 1 0 0 1-1 1h-2M7 12h10"/></svg>
                  <span>拍照看配料</span>
                  <i aria-hidden="true">→</i>
                </button>
                <button type="button" class="se-choice se-choice--expiry" data-se-enter="expiry">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="1"/><path d="M16 3v4M8 3v4M3 10h18M9 15l2 2 4-4"/></svg>
                  <span>查到期</span>
                  <i aria-hidden="true">→</i>
                </button>
              </div>
              <button type="button" class="se-choice se-choice--secondary" data-se-enter="archive">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M8 4v16M16 4v16M3 12h18"/></svg>
                <span>三维档案与教学示例</span>
                <i aria-hidden="true">→</i>
              </button>
            </div>
            <p class="se-status" id="se-archive-status" role="status" hidden></p>
          </section>
        </div>

        <footer class="se-bottom">
          <span></span>
          <button type="button" class="se-pause" data-se-pause>暂停动画</button>
        </footer>
      </div>
    `;

    viewport.append(this.root);
    this.sphereWrap = this.root.querySelector<HTMLElement>(".se-sphere")!;
    this.graphic = this.root.querySelector<SVGSVGElement>("#se-sphere-svg")!;
    this.pauseBtn = this.root.querySelector<HTMLButtonElement>("[data-se-pause]")!;
    this.archiveStatus = this.root.querySelector<HTMLElement>("#se-archive-status")!;

    this.root.addEventListener("click", (e) => {
      const btn = (e.target as Element).closest<HTMLElement>("[data-se-enter]");
      if (btn) {
        const mode = btn.dataset.seEnter;
        if (mode === "expiry") {
          this.handlers.onOpenExpiry?.(btn);
          return;
        }
        if (mode === "archive") void this.enterArchive();
        else void this.exitTo("workbench");
      }
    });

    this.pauseBtn.addEventListener("click", () => {
      const paused = this.root.toggleAttribute("data-paused");
      this.pauseBtn.textContent = paused ? "继续动画" : "暂停动画";
      if (!paused) this.sphereControl?.wake();
    });

    this.start();
  }

  /**
   * 首页已经显示、没有在播进出场动画时，整屏不透明的纸面背景完全盖住背后的三维档案。
   * 进入工作台或三维档案时，exitTo 先把 exiting 置为 true，再通知目标界面；从档案返回首页的飞入动画期间同样不算盖住。
   */
  get covering() {
    return !this.root.hidden && !this.exiting;
  }

  /** 三维档案入口下方的状态：载入中、载入失败的原因；空文字时隐藏。 */
  setArchiveStatus(text: string, tone: "" | "loading" | "failed") {
    this.archiveStatus.textContent = text;
    this.archiveStatus.dataset.tone = tone;
    this.archiveStatus.hidden = !text;
    this.root.querySelector('[data-se-enter="archive"]')?.setAttribute("aria-busy", String(tone === "loading"));
  }

  private async enterArchive() {
    if (this.exiting || this.preparing) return;
    if (this.handlers.prepareArchive) {
      this.preparing = true;
      const ok = await this.handlers.prepareArchive().catch(() => false);
      this.preparing = false;
      if (!ok || this.root.hidden) return;
    }
    void this.exitTo("archive");
  }

  start() {
    this.exiting = false;
    this.root.hidden = false;
    delete this.root.dataset.view;
    delete this.root.dataset.ready;
    for (const p of FLIGHT_PROPS) this.sphereWrap.style.removeProperty(p);
    this.sphereControl?.stop();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.sphereControl = mountEntrySphere(this.graphic, {
      reducedMotion: reduced,
      isPaused: () => this.root.hasAttribute("data-paused"),
    });
    void this.root.offsetWidth;
    this.root.dataset.ready = "";
  }

  async returnAnimated() {
    if (this.exiting) return;
    this.exiting = true;
    this.root.hidden = false;
    delete this.root.dataset.view;
    for (const p of FLIGHT_PROPS) this.sphereWrap.style.removeProperty(p);

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.sphereControl?.stop();
    this.sphereControl = mountEntrySphere(this.graphic, {
      reducedMotion: reduced,
      isPaused: () => this.root.hasAttribute("data-paused"),
    });

    const bounds = this.graphic.getBoundingClientRect();
    const animate = !reduced && bounds.width > 0;

    if (animate) {
      const vw = this.root.clientWidth || window.innerWidth;
      const width = Math.max(1, Math.round(bounds.width * 1.45));
      const end = Math.max(bounds.width * 4.5, (2.0 * vw * 680) / 456);
      const values = [
        `${bounds.x + bounds.width / 2}px`,
        `${bounds.y + bounds.height / 2}px`,
        `${width}px`,
        String(bounds.width / width),
        String(end / width),
        `${1.5 * vw}px`,
        "1",
      ];
      FLIGHT_PROPS.forEach((prop, idx) => this.sphereWrap.style.setProperty(prop, values[idx]));
      this.root.dataset.ready = "";
      void this.root.offsetWidth;
      this.root.dataset.view = "return";
      const anim = this.sphereWrap.getAnimations().find((a) => (a as CSSAnimation).animationName === "se-flight");
      if (anim) await anim.finished.catch(() => {});
      delete this.root.dataset.view;
      for (const p of FLIGHT_PROPS) this.sphereWrap.style.removeProperty(p);
    } else {
      this.root.dataset.ready = "";
    }

    this.exiting = false;
    // 回到首页后焦点留在首页里，不停在背后已不可用的按钮上。
    this.root.querySelector<HTMLElement>('[data-se-enter="workbench"]')?.focus({ preventScroll: true });
  }

  private async exitTo(target: "workbench" | "archive") {
    if (this.exiting) return;
    this.exiting = true;

    const bounds = this.graphic.getBoundingClientRect();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animate = !reduced && bounds.width > 0;

    if (animate) {
      const vw = this.root.clientWidth || window.innerWidth;
      const width = Math.max(1, Math.round(bounds.width * 1.45));
      const end = Math.max(bounds.width * 4.5, (2.0 * vw * 680) / 456);
      const values = [
        `${bounds.x + bounds.width / 2}px`,
        `${bounds.y + bounds.height / 2}px`,
        `${width}px`,
        String(bounds.width / width),
        String(end / width),
        `${1.5 * vw}px`,
        getComputedStyle(this.graphic).opacity,
      ];
      FLIGHT_PROPS.forEach((prop, idx) => this.sphereWrap.style.setProperty(prop, values[idx]));
    }

    this.sphereControl?.stop();
    this.sphereControl = undefined;

    // 提前唤醒目标页面，让点阵球体淡出时下方界面已经平滑就位
    if (target === "workbench") this.handlers.onEnterWorkbench();
    else this.handlers.onEnterArchive();

    this.root.dataset.view = "exit";
    if (animate) {
      const anim = this.sphereWrap.getAnimations().find((a) => (a as CSSAnimation).animationName === "se-flight");
      if (anim) await anim.finished.catch(() => {});
    }

    this.root.hidden = true;
    for (const p of FLIGHT_PROPS) this.sphereWrap.style.removeProperty(p);
    this.exiting = false;
    this.handlers.onHidden?.();
  }
}
