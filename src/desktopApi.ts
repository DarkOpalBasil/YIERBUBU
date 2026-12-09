import type { Character } from './bearScene';
import type { KeyboardLayout } from './keyboard';

export type { Character };

interface PetWindow {
  listen<T>(event: string, callback: (event: { payload: T }) => void): Promise<() => void>;
}

export interface PetPreferences {
  character: Character;
  scale: number;
  opacity: number;
  alwaysOnTop: boolean;
  keyProjection: boolean;
  devicesFacePet: boolean;
  // 流汗/皱眉触发参数：每秒按键数阈值 与 连续时长（毫秒）。
  sweatRatePerSec: number;
  sweatDelayMs: number;
  // 消退时是否抬臂擦汗。
  sweatWipe: boolean;
  keyboardLayout: KeyboardLayout;
}

export type PreferenceChange =
  | {
      [Name in keyof PetPreferences]: { kind: Name; value: PetPreferences[Name] };
    }[keyof PetPreferences]
  | { kind: 'autostart' | 'overFullscreen' | 'autostartGameMode'; value: boolean };

export interface PassThroughCursor {
  x: number;
  y: number;
}

export interface PetSettings {
  preferences: PetPreferences;
  inputEnabled: boolean;
  autostart: boolean;
  passThroughCursor?: PassThroughCursor | null;
  gameMode?: boolean;
  autostartGameMode?: boolean;
  macosInput?: MacosInputStatus;
  overFullscreen?: boolean;
  linuxInput?: LinuxInputStatus;
}

export type MacosInputStatus = 'running' | 'paused' | 'needsPermission' | 'unavailable' | 'unsupported';
export type LinuxInputStatus = 'running' | 'wayland' | 'unavailable';

declare global {
  interface Window {
    __TAURI__?: {
      window: { getCurrentWindow(): PetWindow };
      core: { invoke<T>(command: string, args?: Record<string, unknown> | ArrayBuffer): Promise<T> };
    };
  }
}

export const tauri = window.__TAURI__;
