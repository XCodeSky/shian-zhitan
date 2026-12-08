// 背景音乐与无关游戏音频已移除，保留静默接口以维持视觉与动效管线完整运行。

export type Sound =
  | "page-open"
  | "page-close"
  | "ui-tick"
  | "brand"
  | "text-reveal"
  | "key"
  | "tick"
  | "column"
  | "open"
  | "confirm"
  | "back"
  | "scan"
  | "welcome"
  | "array"
  | "inspect"
  | "explode"
  | "assemble";

export type SoundScene = "boot" | "archive" | "detail" | "viewer";

export type AudioPreferences = {
  sound: boolean;
  music: boolean;
  soundVolume: number;
  musicVolume: number;
};

export class TerminalAudio {
  configure(_prefs: Partial<AudioPreferences>) {}
  holdForEntry() {}
  releaseEntry() {}
  cancelEntry() {}
  prepareMusic() {
    return Promise.resolve([] as ArrayBuffer[]);
  }
  unlock() {
    return Promise.resolve(true);
  }
  setScene(_scene: SoundScene) {}
  restartBoot() {}
  updateBoot(_time: number, _frozen = false) {}
  play(_sound: Sound, _pan?: number) {}
  setHostPaused(_paused: boolean) {}
  dispose() {}
  stats() {
    return { enabled: false, music: false, state: "disabled" };
  }
}
