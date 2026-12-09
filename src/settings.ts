import './settings.css';
import { tauri, type LinuxInputStatus, type MacosInputStatus, type PetPreferences, type PetSettings, type PreferenceChange } from './desktopApi';
import { defaultKeyboardLayout, isKeyboardLayout } from './keyboard';

const form = document.querySelector<HTMLFormElement>('#settings')!;
const fields = document.querySelector<HTMLFieldSetElement>('#settings-fields')!;
const status = document.querySelector<HTMLParagraphElement>('#settings-status')!;

type RangeKind = 'scale' | 'opacity' | 'sweatRatePerSec' | 'sweatDelayMs';
const percentFormat = (v: number) => `${v}%`;
// 毫秒滑块显示成秒，最多一位小数（500ms → 0.5 秒，3000ms → 3 秒）。
const msFormat = (v: number) => {
  const sec = v / 1000;
  return `${Number.isInteger(sec) ? sec : sec.toFixed(1)} 秒`;
};
const rateFormat = (v: number) => `${v} 个/秒`;
const ranges: ReadonlyArray<{ kind: RangeKind; input: HTMLInputElement; output: HTMLOutputElement; format: (v: number) => string }> = ([
  'scale',
  'opacity',
  'sweatRatePerSec',
  'sweatDelayMs',
] as const).map((kind: RangeKind) => ({
  kind,
  input: document.querySelector<HTMLInputElement>(`#pet-${kind}`)!,
  output: document.querySelector<HTMLOutputElement>(`#${kind}-value`)!,
  format: kind === 'scale' || kind === 'opacity' ? percentFormat
    : kind === 'sweatRatePerSec' ? rateFormat
    : msFormat,
}));
const deviceDirection = document.querySelector<HTMLSelectElement>('#device-direction')!;
const keyboardLayout = document.querySelector<HTMLSelectElement>('#keyboard-layout')!;
const gameMode = document.querySelector<HTMLElement>('#game-mode')!;
const gameModeAction = document.querySelector<HTMLButtonElement>('#game-mode-action')!;
const gameModeActive = document.querySelector<HTMLSpanElement>('#game-mode-active')!;
const gameModeStatus = document.querySelector<HTMLParagraphElement>('#game-mode-status')!;
const gameModeDialog = document.querySelector<HTMLDialogElement>('#game-mode-dialog')!;
const autostartGameModeRow = document.querySelector<HTMLDivElement>('#autostart-game-mode')!;
const macosInput = document.querySelector<HTMLDivElement>('#macos-input')!;
const macosInputAction = document.querySelector<HTMLButtonElement>('#macos-input-action')!;
const macosInputStatus = document.querySelector<HTMLParagraphElement>('#macos-input-status')!;
const macosOverFullscreen = document.querySelector<HTMLDivElement>('#macos-over-fullscreen')!;
const linuxInputStatus = document.querySelector<HTMLParagraphElement>('#linux-input-status')!;
const linuxInputLabels: Record<LinuxInputStatus, string> = {
  running: 'X11 全局键鼠同步已就绪，可通过桌宠右键菜单暂停。',
  wayland: '当前为 Wayland 会话，仅响应桌宠窗口内的键鼠。要在其他应用输入时同步动作，请注销后在登录界面选择「Ubuntu on Xorg」。窗口置顶和位置恢复也可能受 Wayland 限制。',
  unavailable: '无法启动全局键鼠同步。请确认使用「Ubuntu on Xorg」会话，并已安装 libx11-6 和 libxi6，然后重新打开应用。',
};
const macosInputLabels: Record<MacosInputStatus, { action?: string; detail: string }> = {
  running: { action: '暂停', detail: '桌宠可在后台响应键鼠。' },
  paused: { action: '恢复', detail: '全局键鼠同步已暂停。' },
  needsPermission: {
    action: '请求授权',
    detail: '请在系统设置的「隐私与安全性 → 输入监控」中允许 YIERBUBU。若系统提示，请重新打开应用。',
  },
  unavailable: { action: '重试', detail: '暂时无法开启键鼠同步，请重试或重新打开应用。' },
  unsupported: { detail: '全局键鼠同步需要 macOS 10.15 或更高版本。' },
};
let macosInputState: MacosInputStatus | undefined;
let macosInputUpdating = false;
let macosInputRefreshPending = false;
let saving = Promise.resolve();
// Windows 上才有「始终以游戏模式启动」；undefined 表示当前平台不支持。
let autostartGameModeAvailable = false;

function syncAutostartGameModeRow(): void {
  const autostartInput = form.querySelector<HTMLInputElement>('input[name="autostart"]')!;
  autostartGameModeRow.hidden = !autostartGameModeAvailable || !autostartInput.checked;
}

function displayRange({ input, output, format }: (typeof ranges)[number]): void {
  const label = format(input.valueAsNumber);
  output.value = label;
  input.setAttribute('aria-valuetext', label);
}

function displayPreferences(preferences: PetPreferences, autostart: boolean, overFullscreen?: boolean, autostartGameMode?: boolean): void {
  for (const range of ranges) {
    range.input.value = String(preferences[range.kind]);
    displayRange(range);
  }
  deviceDirection.value = String(preferences.devicesFacePet);
  keyboardLayout.value = isKeyboardLayout(preferences.keyboardLayout)
    ? preferences.keyboardLayout : defaultKeyboardLayout;
  macosOverFullscreen.hidden = overFullscreen === undefined;
  autostartGameModeAvailable = autostartGameMode !== undefined;
  for (const input of form.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')) {
    if (input.name === 'autostart' || input.name === 'overFullscreen' || input.name === 'autostartGameMode') {
      const value = input.name === 'autostart' ? autostart
        : input.name === 'overFullscreen' ? overFullscreen
        : autostartGameMode;
      input.checked = value === true;
      continue;
    }
    const value = preferences[input.name as keyof PetPreferences];
    input.checked = input.type === 'radio' ? input.value === String(value) : value === true;
  }
  syncAutostartGameModeRow();
}

function showError(message: string, error?: unknown): void {
  if (error) console.error(message, error);
  status.textContent = message;
  status.hidden = false;
}

async function loadSettings(): Promise<void> {
  if (!tauri) {
    showError('请从桌宠打开设置。');
    return;
  }
  try {
    const { preferences, autostart, gameMode: gameModeEnabled, macosInput, overFullscreen, autostartGameMode, linuxInput } =
      await tauri.core.invoke<PetSettings>('get_pet_settings');
    displayPreferences(preferences, autostart, overFullscreen, autostartGameMode);
    displayMacosInput(macosInput);
    gameMode.hidden = gameModeEnabled === undefined;
    gameModeAction.hidden = gameModeEnabled === true;
    gameModeActive.hidden = gameModeEnabled !== true;
    linuxInputStatus.hidden = linuxInput === undefined;
    linuxInputStatus.textContent = linuxInput === undefined ? '' : linuxInputLabels[linuxInput];
    fields.disabled = false;
  } catch (error) {
    showError('读取设置失败。', error);
  }
}

gameModeAction.addEventListener('click', () => {
  gameModeStatus.textContent = '';
  gameModeDialog.showModal();
});

gameModeDialog.addEventListener('submit', async (event) => {
  if (!tauri || event.submitter?.getAttribute('value') !== 'restart') return;
  event.preventDefault();
  fields.disabled = true;
  gameModeDialog.close();
  gameModeStatus.textContent = '正在请求 Windows 管理员权限…';
  try {
    await saving;
    await tauri.core.invoke('restart_in_game_mode');
  } catch (error) {
    gameModeStatus.textContent = typeof error === 'string' ? error : '无法重启 YIERBUBU，请重试。';
    fields.disabled = false;
    gameModeAction.focus();
  }
});

function displayMacosInput(state: MacosInputStatus | undefined): void {
  macosInputState = state;
  macosInput.hidden = state === undefined;
  if (state === undefined) return;
  const { action, detail } = macosInputLabels[state];
  macosInputAction.hidden = action === undefined;
  macosInputAction.textContent = action ?? '';
  macosInputStatus.textContent = detail;
}

async function updateMacosInput(enabled?: boolean): Promise<void> {
  if (!tauri || macosInputState === undefined) return;
  const refreshing = enabled === undefined;
  if (macosInputUpdating) {
    if (refreshing) macosInputRefreshPending = true;
    return;
  }
  macosInputUpdating = true;
  macosInputAction.disabled = true;
  try {
    if (refreshing) {
      const settings = await tauri.core.invoke<PetSettings>('get_pet_settings');
      displayMacosInput(settings.macosInput);
    } else {
      displayMacosInput(await tauri.core.invoke<MacosInputStatus>('set_macos_input', { enabled }));
      status.hidden = true;
    }
  } catch (error) {
    showError(refreshing ? '读取键鼠同步状态失败。' : '更新键鼠同步状态失败。', error);
  } finally {
    macosInputUpdating = false;
    macosInputAction.disabled = false;
    if (macosInputRefreshPending) {
      macosInputRefreshPending = false;
      void updateMacosInput();
    }
  }
}

window.addEventListener('focus', () => {
  void updateMacosInput();
});

macosInputAction.addEventListener('click', () => {
  void updateMacosInput(macosInputState !== 'running');
});

function preferenceFor(input: EventTarget | null): PreferenceChange | undefined {
  if (input === deviceDirection) return { kind: 'devicesFacePet', value: deviceDirection.value === 'true' };
  if (input === keyboardLayout && isKeyboardLayout(keyboardLayout.value)) {
    return { kind: 'keyboardLayout', value: keyboardLayout.value };
  }
  if (!(input instanceof HTMLInputElement)) return;
  switch (input.name) {
    case 'character':
      return { kind: 'character', value: input.value === '布布' ? '布布' : '一二' };
    case 'alwaysOnTop':
      return { kind: 'alwaysOnTop', value: input.checked };
    case 'keyProjection':
      return { kind: 'keyProjection', value: input.checked };
    case 'sweatWipe':
      return { kind: 'sweatWipe', value: input.checked };
    case 'autostart':
    case 'overFullscreen':
    case 'autostartGameMode':
      return { kind: input.name, value: input.checked };
  }
}

async function savePreference(change: PreferenceChange): Promise<void> {
  try {
    await tauri?.core.invoke('set_pet_preference', { change });
    status.hidden = true;
  } catch (error) {
    showError('保存设置失败。', error);
    // 保存失败时重新读取，避免勾选框停留在未生效的状态。
    void loadSettings();
  }
}

for (const range of ranges) {
  const { kind, input } = range;
  let pending: number | undefined;
  let queued = false;
  input.addEventListener('input', () => {
    displayRange(range);
    pending = input.valueAsNumber;
    if (queued) return;
    queued = true;
    saving = saving.then(async () => {
      // 拖动快于设置更新时，跳过中间值，保留最后一次选择。
      while (pending !== undefined) {
        const value = pending;
        pending = undefined;
        await savePreference({ kind, value });
      }
      queued = false;
    });
  });
}

form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('change', (event) => {
  const change = preferenceFor(event.target);
  if (!change) return;
  // 关闭开机自启动时同步收起并取消「始终以游戏模式启动」。
  if (change.kind === 'autostart' && !change.value) {
    const gameModeInput = form.querySelector<HTMLInputElement>('input[name="autostartGameMode"]')!;
    if (gameModeInput.checked) {
      gameModeInput.checked = false;
      saving = saving.then(() => savePreference({ kind: 'autostartGameMode', value: false }));
    }
    syncAutostartGameModeRow();
  } else if (change.kind === 'autostart') {
    syncAutostartGameModeRow();
  }
  saving = saving.then(() => savePreference(change));
});

void loadSettings();
