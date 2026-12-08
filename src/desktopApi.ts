import type { Character } from './bearScene';

export type { Character };

interface PetWindow {
  startDragging(): Promise<void>;
  listen<T>(event: string, callback: (event: { payload: T }) => void): Promise<() => void>;
}

export interface PetPreferences {
  character: Character;
  scale: number;
  opacity: number;
  alwaysOnTop: boolean;
  keyProjection: boolean;
  devicesFacePet: boolean;
}

export type PreferenceChange =
  | {
      [Name in keyof PetPreferences]: { kind: Name; value: PetPreferences[Name] };
    }[keyof PetPreferences]
  | { kind: 'autostart' | 'overFullscreen' | 'autostartGameMode'; value: boolean };

export interface PetSettings {
  preferences: PetPreferences;
  inputEnabled: boolean;
  autostart: boolean;
  gameMode?: boolean;
  autostartGameMode?: boolean;
  macosInput?: MacosInputStatus;
  overFullscreen?: boolean;
}

export type MacosInputStatus = 'running' | 'paused' | 'needsPermission' | 'unavailable' | 'unsupported';

declare global {
  interface Window {
    __TAURI__?: {
      window: { getCurrentWindow(): PetWindow };
      core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
    };
  }
}

export const tauri = window.__TAURI__;
