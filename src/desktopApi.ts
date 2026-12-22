import type { SavedAccessoryState } from './accessories';
import type { Character } from './bearScene';
import type { CharacterRef, PackSummary } from './characters/types';
import type { VectorPackData } from './characters/vector/schema';
import type { KeyboardLayout } from './keyboard';

export type { Character };

interface PetWindow {
  listen<T>(event: string, callback: (event: { payload: T }) => void): Promise<() => void>;
}

export type UpdateMode = 'manual' | 'auto';

// 注视优先级：键盘优先时视线跟随正在敲的键；鼠标优先时视线跟随移动/点击的鼠标。
export type GazePriority = 'keyboard' | 'mouse';

export interface RestReminderPreferences {
  enabled: boolean;
  minutes: number;
  condition: 'noFishing' | 'interval';
}

export const defaultRestReminder: Readonly<RestReminderPreferences> = {
  enabled: false,
  minutes: 30,
  condition: 'noFishing',
};

export interface PetPreferences {
  character: Character;
  scale: number;
  opacity: number;
  alwaysOnTop: boolean;
  keyProjection: boolean;
  // 按键投影升起高度百分比（相对默认值）。
  projectionHeight: number;
  pawSupport?: boolean;
  powerSaving?: boolean;
  headphones?: boolean;
  accessories?: Readonly<Record<string, SavedAccessoryState>>;
  devicesFacePet: boolean;
  // 流汗/皱眉触发参数：每秒按键数阈值 与 连续时长（毫秒）。
  sweatRatePerSec: number;
  sweatDelayMs: number;
  // 消退时是否抬臂擦汗。
  sweatWipe: boolean;
  keyboardLayout: KeyboardLayout;
  updateMode: UpdateMode;
  gazePriority: GazePriority;
  restReminder: RestReminderPreferences;
}

export interface AccessoryPreferenceChange {
  accessoryId: string;
  enabled: boolean;
  model?: string;
  variant?: string;
}

// The backend updates a single accessory at a time, including legacy headphones.
type EditablePreference = Exclude<keyof PetPreferences, 'headphones' | 'accessories'>;

export type PreferenceChange =
  | {
      [Name in EditablePreference]: { kind: Name; value: Required<PetPreferences>[Name] };
    }[EditablePreference]
  | { kind: 'accessory'; value: AccessoryPreferenceChange }
  | { kind: 'overFullscreen'; value: boolean };

export interface AutostartState {
  enabled: boolean;
  gameMode?: boolean;
}

export interface PassThroughCursor {
  x: number;
  y: number;
}

export type CharacterSelection = CharacterRef;

export interface CharacterSelectionSnapshot {
  requestSeq?: number;
  selection: CharacterSelection;
  version: number;
}

export interface CharacterActivationRequest {
  selection: CharacterSelection;
  requestSeq: number;
}

export interface CharacterActivationResponse {
  status: 'requested' | 'deferred';
  selection: CharacterSelection;
  requestSeq: number;
}

export interface PackValidationIssue {
  code: string;
  field: string;
  message: string;
}

export interface PackError {
  code: string;
  field: string;
  message: string;
  issues?: PackValidationIssue[];
}

export interface ValidatedPackPayload extends VectorPackData {
  summary: PackSummary;
  license?: string;
}

export interface PetSettings {
  appVersion: string;
  sceneTop?: number;
  musicAvailable?: boolean;
  preferences: PetPreferences;
  characterSelection?: CharacterSelection;
  selectionVersion?: number;
  selectionFallbackReason?: string;
  inputEnabled: boolean;
  autostart: boolean;
  autostartGameMode?: boolean;
  passThroughCursor?: PassThroughCursor | null;
  gameMode?: boolean;
  macosInput?: MacosInputStatus;
  lowPowerMode?: boolean;
  overFullscreen?: boolean;
  linuxInput?: LinuxInputStatus;
}

export type ManualCheckResult =
  | { status: 'upToDate' }
  | { status: 'available'; version: string }
  | { status: 'failed'; message: string };

export type UpdatePhase = 'available' | 'downloading' | 'installing' | 'error';

export interface UpdatePromptState {
  currentVersion: string;
  version: string;
  notes: string;
  allowIgnoreVersion: boolean;
  phase: UpdatePhase;
  downloaded: number;
  total: number | null;
  error: string | null;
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

export function formatVersion(version: string): string {
  const trimmed = version.trim();
  return trimmed.startsWith('v') || trimmed.startsWith('V') ? trimmed : `v${trimmed}`;
}
