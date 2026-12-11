import './style.css';
import {
  defaultKeyboardLayout, isKeyboardLayout, isMainTypingKey, keyAtPoint, keyForCode, keyHand, keyPoint, keyPosition,
  keyboardSilhouetteFor, type KeyboardLayout, type KeyPlacement,
} from './keyboard';
import {
  addMouseClickEffect, drawMouseClickEffects, emptyMouseButtonDepths, mouseGripPoint, mouseHomeFor,
  type MouseButton, type MouseClickEffect, type MousePosition,
} from './mouse';
import { drawBearScene, drawSceneChair, scene, type Character, type HeadHitArea, type HeadRubMotion, type PawMotion } from './bearScene';
import { drawFishingFrame, fishingEntryFrame, fishingFrameMs } from './fishing';
import { fishingChairMotion, fishingEnterMs, fishingHandoff } from './fishingChairMotion';
import { smoothStep } from './drawUtils';
import {
  bobaDurationMs, deepSleepIdleMs, deskIdleEnterMs, deskIdleExitPoseAt, deskIdleFrameMs, deskIdlePoseAt, idleDelayMs,
  isLateNight, shortIdleCooldownMs, teaDurationMs, shortIdleMaxMs, shortIdleMinMs, shortIdleTriggerChance, type DeskIdlePose,
  type IdleKind,
} from './idleActions';
import { characterSwitchMs, drawCharacterSwitch, switchSpritesReady } from './characterSwitch';
import { drawEntrance, drawFarewellText, entranceMs } from './entrance';
import { drawExit, exitMs, redrawWhenExitLoads, releaseExitBuffer } from './exit';
import { drawHangFrame, hangHook } from './hang';
import { drawStretchFrame } from './stretch';
import { stretchChairMotion, stretchDurationMs } from './stretchMotion';
import { whistleDurationMs } from './whistle';
import { drawMakeupFrame } from './makeup';
import { makeupDurationMs, makeupNextFrameIn } from './makeupMotion';
import { nosePickDurationMs, nosePickNextFrameIn } from './nosePick';
import { noodleDurationMs } from './noodle';
import { drumstickDurationMs } from './drumstick';
import { drawCheekRubFrame } from './cheekRub';
import { cheekRubDurationMs, cheekRubExitDuration } from './cheekRubMotion';
import { drawCheekPinchFrame, type CheekPinchMotion } from './cheekPinch';
import { wipeDurationMs } from './wipeSweat';
import {
  addCanvasKeyProjection, clearCanvasKeyProjections, clearDomKeyProjections, drawCanvasKeyProjections,
  showKeyProjection, type CanvasKeyProjection,
} from './keyProjection';
import {
  defaultRestReminder, tauri, type GazePriority, type PassThroughCursor, type PetPreferences,
  type PetSettings, type RestReminderPreferences,
} from './desktopApi';
import {
  drawRestReminderButton, drawRestReminderTitle, positionRestReminderButton, restReminderButtonDelayMs,
  restReminderResponseMs, restReminderSceneOffset, restReminderTitleFrameMs,
} from './restReminder';

const contactProgress = 0.75;
const minTapProgress = 0.94;
const changeKeySeconds = 0.06;
const mouseIdleDelayMs = 350;
// 鼠标优先时，最近一次鼠标输入后继续注视光标的保持时长。
const mouseGazeHoldMs = 1200;
// 鼠标优先时轮询系统光标位置的间隔。
const cursorPollMs = 50;
const typingIdleDelayMs = 450;
const keyReleaseForMouse = 0.38;
const headRubRadius = 78;
const windowDragThreshold = 4;
// 流汗/皱眉触发参数可在「更多设置」里调整，这里给出与旧版本一致的默认基准。
// 采用“打字频率”模型：统计最近 1 秒内按了几次键，达到阈值并持续“连续时长”后才冒汗。
const SWEAT_WINDOW_MS = 1000;   // 频率统计的滚动窗口（1 秒 → 计数即“每秒按键数”）
const SWEAT_BREAK_MS = 1000;    // 停顿超过此值判定为中断，重置频率与紧张计时
let sweatRatePerSec = 4;         // 每秒按键数阈值：≥ 此值算“快速打字”
let sweatDelayMs = 3_000;        // 连续保持上述频率多久才开始冒汗
const sweatFadeMs = 900;         // 消退时平滑淡出的时长（更长更柔和）
const sweatHoldMs = 2_000;       // 触发后至少保持满汗/满眉的时间（即使随后停手）
const browRelaxMs = 300;         // 停手后眉毛先于汗水快速舒展
const typingBrowRampMs = 3_000;  // 冒汗后皱眉从微皱到皱满的加深时长
// 擦汗是可选消退动画；关闭时始终使用平滑淡出。
let sweatWipeEnabled = false;

// 由设置面板同步流汗参数；越界或非数值回退到默认基准。
function applySweatSettings(prefs: {
  sweatRatePerSec?: number; sweatDelayMs?: number; sweatWipe?: boolean;
}): void {
  sweatRatePerSec = Number.isFinite(prefs.sweatRatePerSec)
    && (prefs.sweatRatePerSec as number) >= 1 && (prefs.sweatRatePerSec as number) <= 15
    ? Math.round(prefs.sweatRatePerSec as number)
    : 5;
  sweatDelayMs = Number.isFinite(prefs.sweatDelayMs)
    && (prefs.sweatDelayMs as number) >= 500 && (prefs.sweatDelayMs as number) <= 10_000
    ? Math.round(prefs.sweatDelayMs as number)
    : 3_000;
  sweatWipeEnabled = prefs.sweatWipe ?? false;
}
const fishingExitMs = 1_340;
const fishingCycleStartMs = fishingEnterMs * fishingHandoff;
const fishingEntryOffsetMs = 62;
const passThroughHoverOpacity = 50;
const passThroughHoverRecheckMs = 100;
const restReminderAnnouncement = '休息时间到';

type PetAction =
  | { kind: 'key' | 'backgroundKey'; code: string; down: boolean }
  | { kind: 'mouse'; dx: number; dy: number }
  | { kind: 'mouseButton'; button: MouseButton; down: boolean }
  | { kind: 'activity' }
  | { kind: 'reset' };

const petWindow = tauri?.window.getCurrentWindow();
if (petWindow) document.documentElement.classList.add('desktop-pet');

interface KeyMotion {
  key: KeyPlacement;
  holds: number;
  progress: number;
  completingTap: boolean;
  expandedMousePaw: boolean;
}

interface MouseButtonMotion {
  held: boolean;
  progress: number;
  completingTap: boolean;
}

const mouseButtonOrder: readonly MouseButton[] = ['left', 'right', 'middle'];
const mouseButtonLabels: Record<MouseButton, string> = {
  left: '左键',
  right: '右键',
  middle: '滚轮键',
};

function mouseButtonFromDom(button: number): MouseButton | undefined {
  if (button === 0) return 'left';
  if (button === 1) return 'middle';
  if (button === 2) return 'right';
  return undefined;
}

interface HandTarget {
  id: KeyPlacement | 'mouse';
  pose: PawMotion;
}

interface HandMotion {
  target: HandTarget['id'] | null;
  pose: PawMotion | null;
  from: PawMotion | null;
  travel: number;
}

interface HeadRubGesture {
  pointerId: number;
  start: MousePosition;
  offset: MousePosition;
}

interface PendingKeyTap {
  pointerId: number;
  start: MousePosition;
  key: KeyPlacement;
}

interface FishingMotion {
  amount: number;
  elapsedMs: number;
}

type LongIdleKind = 'fishing' | 'phone';
type RestReminder =
  | { phase: 'rubbing'; respondBy: number | null }
  | { phase: 'closing'; rubbingElapsedMs: number; stretch: boolean }
  | { phase: 'stretching' };

const shortIdleActions = {
  tea: { durationMs: teaDurationMs, weight: 2 },
  boba: { durationMs: bobaDurationMs, weight: 2 },
  noodle: { durationMs: noodleDurationMs, weight: 0 },
  drumstick: { durationMs: drumstickDurationMs, weight: 0 },
  cheekRub: { durationMs: cheekRubDurationMs, weight: 2 },
  stretch: { durationMs: stretchDurationMs, weight: 2 },
  whistle: { durationMs: whistleDurationMs, weight: 1 },
  makeup: {
    durationMs: makeupDurationMs, weight: 2, nextFrameIn: makeupNextFrameIn,
    ready: (character: Character) => character === '一二',
  },
  nosePick: {
    durationMs: nosePickDurationMs, weight: 2, nextFrameIn: (elapsedMs: number) => nosePickNextFrameIn(elapsedMs, deskIdleFrameMs),
    ready: (character: Character) => character === '布布',
  },
};
type ShortIdleKind = keyof typeof shortIdleActions;
const shortIdleKinds = Object.keys(shortIdleActions) as ShortIdleKind[];

function isShortIdle(kind: string): kind is ShortIdleKind {
  return Object.hasOwn(shortIdleActions, kind);
}

function pickShortIdle(character: Character): ShortIdleKind {
  const available = shortIdleKinds.filter(kind => {
    const action = shortIdleActions[kind];
    return action.weight > 0 && (!('ready' in action) || action.ready(character));
  });
  let draw = Math.random() * available.reduce((total, kind) => total + shortIdleActions[kind].weight, 0);
  for (const kind of available) {
    draw -= shortIdleActions[kind].weight;
    if (draw < 0) return kind;
  }
  return available[available.length - 1];
}

// 右键「随机动作」：在当前角色可播放的全部动作里加权随机（补妆仅一二、抠鼻屎仅布布）。
// 自动待机权重为 0 的动作（如吃泡面、吃鸡腿）在这里至少给 1，保证随机动作能覆盖全部动作。
function pickRandomIdle(character: Character): IdleKind {
  const available: { kind: IdleKind; weight: number }[] = [
    { kind: 'fishing', weight: 1 },
    { kind: 'phone', weight: 1 },
  ];
  for (const kind of shortIdleKinds) {
    const action = shortIdleActions[kind];
    if ('ready' in action && !action.ready(character)) continue;
    available.push({ kind, weight: Math.max(1, action.weight) });
  }
  let draw = Math.random() * available.reduce((total, entry) => total + entry.weight, 0);
  for (const entry of available) {
    draw -= entry.weight;
    if (draw < 0) return entry.kind;
  }
  return available[available.length - 1].kind;
}

function randomShortIdleDelay(): number {
  return shortIdleMinMs + Math.random() * (shortIdleMaxMs - shortIdleMinMs);
}

type IdleExit =
  | { kind: 'fishing'; at: number; elapsedMs: number }
  | { kind: 'desk'; at: number; from: DeskIdlePose; manual?: boolean };

const idleDescriptions: Record<IdleKind, string> = {
  fishing: '正在摸鱼',
  phone: '正在偷偷玩手机',
  tea: '正在喝热茶',
  boba: '正在喝珍珠奶茶',
  noodle: '正在吃泡面',
  drumstick: '正在吃鸡腿',
  cheekRub: '正在揉脸',
  stretch: '正在伸懒腰',
  whistle: '正在吹口哨',
  makeup: '正在补妆',
  nosePick: '正在抠鼻屎',
  sleep: '正在打瞌睡',
};

function idleEnterDuration(kind: IdleKind): number {
  return kind === 'fishing' ? fishingEnterMs : deskIdleEnterMs[kind];
}

const canvas = document.querySelector<HTMLCanvasElement>('#bear-scene');
const status = document.querySelector<HTMLParagraphElement>('#press-status');
const characters = document.querySelector<HTMLFieldSetElement>('#characters');
const context = canvas?.getContext('2d');

if (!canvas || !status || !context || !characters) {
  throw new Error('一二和布布的画面需要 Canvas 2D、角色选择和按键状态提示。');
}

void startBearScene(canvas, context, status, characters);

// 悬停提示：满足 3 秒才显示，移开或操作立即隐藏，避免原生 title 立刻弹出的干扰。
function installHoverTip(target: HTMLElement): void {
  const tip = document.createElement('div');
  tip.className = 'pet-hover-tip';
  tip.textContent = '按住头顶揉一揉，按住左脸颊捏一捏，拖动身体或键盘移动桌宠，双击或右键播放随机动作';
  tip.hidden = true;
  document.body.append(tip);

  let timer: number | undefined;
  const hide = () => {
    window.clearTimeout(timer);
    timer = undefined;
    tip.hidden = true;
  };
  target.addEventListener('pointerenter', (event) => {
    if (event.pointerType && event.pointerType !== 'mouse') return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      tip.hidden = false;
    }, 3_000);
  });
  for (const type of ['pointerleave', 'pointerdown', 'wheel'] as const) {
    target.addEventListener(type, hide, { passive: true });
  }
  window.addEventListener('blur', hide);
}

function pressDepthAt(progress: number): number {
  return Math.max(0, (progress - contactProgress) / (1 - contactProgress));
}

function keyTarget(motion: KeyMotion | null, devicesFacePet: boolean, keyboardLayout: KeyboardLayout): HandTarget | null {
  if (!motion) return null;
  const depth = pressDepthAt(motion.progress);
  return {
    id: motion.key,
    pose: {
      aim: keyPoint(motion.key, depth, devicesFacePet, keyboardLayout),
      swing: Math.min(1, motion.progress / contactProgress),
      pressDepth: depth,
    },
  };
}

function updateHand(hand: HandMotion, target: HandTarget | null, seconds: number): boolean {
  if (!target) {
    hand.target = null;
    hand.pose = null;
    hand.from = null;
    return false;
  }

  const next = target.pose;
  if (hand.target !== target.id) {
    hand.target = target.id;
    hand.from = hand.pose;
    hand.travel = 0;
  }

  // 同一只爪换键或在键盘和鼠标之间切换时，从当前画面接着走。
  hand.travel = Math.min(1, hand.travel + seconds / changeKeySeconds);
  if (hand.from && hand.travel < 1) {
    const mix = hand.travel * hand.travel * (3 - 2 * hand.travel);
    const from = hand.from;
    hand.pose = {
      aim: { x: from.aim.x + (next.aim.x - from.aim.x) * mix, y: from.aim.y + (next.aim.y - from.aim.y) * mix },
      swing: Math.max(0, from.swing + (next.swing - from.swing) * mix - 0.26 * Math.sin(Math.PI * mix)),
      pressDepth: from.pressDepth + (next.pressDepth - from.pressDepth) * mix,
      mouseGrip: (from.mouseGrip ?? 0) * (1 - mix) + (next.mouseGrip ?? 0) * mix,
    };
    return true;
  }

  hand.pose = next;
  hand.from = null;
  return false;
}

function approach(value: number, target: number, blend: number, tolerance: number): number {
  const next = value + (target - value) * blend;
  return Math.abs(next - target) < tolerance ? target : next;
}

async function startBearScene(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  status: HTMLParagraphElement,
  characters: HTMLFieldSetElement,
): Promise<void> {
  const header = characters.closest('header')!;
  const stage = canvas.closest<HTMLDivElement>('.scene-stage')!;
  const projectionControl = document.querySelector<HTMLInputElement>('#pet-key-projection')!;
  const layoutControl = document.querySelector<HTMLSelectElement>('#pet-keyboard-layout');
  const projectionLayer = document.querySelector<HTMLDivElement>('#key-projections')!;
  // The native button owns input and focus. The canvas also paints it for X11's native presentation.
  const restButton = document.querySelector<HTMLButtonElement>('#rest-reminder-acknowledge')!;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  positionRestReminderButton(restButton);
  const canvasProjections: CanvasKeyProjection[] = [];
  let inputEnabled = true;
  const displayContext = ctx;
  let frameBuffer: HTMLCanvasElement | undefined;
  let baseOpacity = 100;
  let sceneOpacity = 100;
  let passThroughCursor: PassThroughCursor | null = null;
  let passThroughHovered = false;
  let lastHoverCheckAt = -Infinity;
  let exitStartedAt: number | null = null;
  // 拖拽期间整个场景只显示「挂钩悬挂」动效，挂钩顶部中心即鼠标位置。
  let dragStartedAt: number | null = null;
  // 非角色区域按下时的起点：移动超过阈值才启动拖拽，单击（无移动）不拖窗口。
  let pendingDragStart: MousePosition | null = null;
  let nativeFrameEnabled = true;
  let nativeFrameVisible = false;
  let nativeFrameTimer: number | undefined;
  let nativeFramePending = false;
  let nativeFrameDirty = false;
  let projectionEnabled = projectionControl.checked;
  // 按键投影升起高度（相对默认值的百分比，100 = 设计值）。
  let projectionHeight = 100;
  let gazePriority: GazePriority = 'keyboard';
  let restPreferences = defaultRestReminder;
  const depths = new Map<KeyPlacement, number>();
  const initialLayout: KeyboardLayout = layoutControl && isKeyboardLayout(layoutControl.value)
    ? layoutControl.value : defaultKeyboardLayout;
  const mouse = { ...mouseHomeFor(initialLayout) };
  const workstation = {
    pressDepths: depths,
    mouse,
    mouseButtons: { ...emptyMouseButtonDepths },
    devicesFacePet: false,
    keyboardLayout: initialLayout,
  };
  let character = syncCharacter();

  function applySceneOpacity(): void {
    const percentage = passThroughHovered && exitStartedAt === null
      ? Math.min(baseOpacity, passThroughHoverOpacity)
      : baseOpacity;
    if (sceneOpacity !== percentage) {
      sceneOpacity = percentage;
      queueNativeFrame();
    }
    const opacity = String(percentage / 100);
    if (stage.style.opacity !== opacity) stage.style.opacity = opacity;
  }

  function setBaseOpacity(percentage: number): void {
    baseOpacity = percentage;
    applySceneOpacity();
  }

  function startPetDragging(): void {
    if (!tauri) return;
    // 拖拽期间只显示挂钩悬挂动效；窗口由 start_pet_dragging 摆到挂钩顶部中心贴住鼠标。
    if (dragStartedAt === null) {
      dragStartedAt = performance.now();
      cancelCharacterPress();
      updateSceneLabel();
      scheduleMotion();
    }
    // 挂钩顶部中心在窗口客户区内的逻辑像素位置（场景坐标按画布尺寸等比换算）。
    const box = canvas.getBoundingClientRect();
    const hook = box.width > 0 && box.height > 0
      ? {
          x: (hangHook.x / scene.width) * box.width + box.left,
          y: (hangHook.y / scene.height) * box.height + box.top,
        }
      : null;
    void tauri.core.invoke('start_pet_dragging', { hook }).catch((error: unknown) => {
      console.error('拖动桌宠窗口失败', error);
      endPetDragging();
    });
  }

  function endPetDragging(): void {
    if (dragStartedAt === null) return;
    dragStartedAt = null;
    wakeFromIdle();
    updateSceneLabel();
    scheduleMotion();
  }

  function isCursorOnCharacter(cursor: PassThroughCursor): boolean {
    if (dragStartedAt !== null) return false;
    if (canvas.width <= 0 || canvas.height <= 0) return false;
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(cursor.x * canvas.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(cursor.y * canvas.height)));
    return ctx.getImageData(x, y, 1, 1).data[3] > 0;
  }

  function syncPassThroughHover(force = false): void {
    if (!passThroughCursor || exitStartedAt !== null) {
      lastHoverCheckAt = -Infinity;
      if (!passThroughHovered) return;
      passThroughHovered = false;
      applySceneOpacity();
      return;
    }
    const now = performance.now();
    if (!force && now - lastHoverCheckAt < passThroughHoverRecheckMs) return;
    lastHoverCheckAt = now;
    const hovered = isCursorOnCharacter(passThroughCursor);
    if (passThroughHovered === hovered) return;
    passThroughHovered = hovered;
    applySceneOpacity();
  }

  // 加载设置时 applyProjectionHeight / setBaseOpacity 会触发 scheduleMotion -> isHidden，
  // 这两个状态必须先于设置读取初始化，否则会因暂时性死区抛错并中断整段设置应用。
  let windowVisible = true;
  let frameId: number | null = null;

  if (tauri) {
    const { core } = tauri;
    try {
      const settings = await core.invoke<PetSettings>('get_pet_settings');
      inputEnabled = settings.inputEnabled;
      if (settings.linuxInput !== undefined && settings.linuxInput !== 'wayland') {
        const buffer = document.createElement('canvas');
        const drawingContext = buffer.getContext('2d');
        if (drawingContext) {
          frameBuffer = buffer;
          ctx = drawingContext;
          displayContext.globalCompositeOperation = 'copy';
        }
      }
      character = settings.preferences.character;
      projectionEnabled = settings.preferences.keyProjection;
      applyProjectionHeight(settings.preferences.projectionHeight ?? 80);
      gazePriority = settings.preferences.gazePriority ?? 'keyboard';
      restPreferences = settings.preferences.restReminder ?? defaultRestReminder;
      workstation.devicesFacePet = settings.preferences.devicesFacePet;
      passThroughCursor = settings.passThroughCursor ?? null;
      if (isKeyboardLayout(settings.preferences.keyboardLayout)) {
        workstation.keyboardLayout = settings.preferences.keyboardLayout;
        Object.assign(mouse, mouseHomeFor(workstation.keyboardLayout));
      }
      setBaseOpacity(settings.preferences.opacity);
      applySweatSettings(settings.preferences);
    } catch (error) {
      console.error('读取桌宠设置失败', error);
    }
    canvas.tabIndex = 0;
    installHoverTip(canvas);
    canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      resetMouseButtons();
      clearMouseClickEffects(80);
      void core.invoke('open_pet_menu', { x: event.clientX, y: event.clientY }).catch((error: unknown) => {
        console.error('打开桌宠菜单失败', error);
        status.textContent = '打开桌宠菜单失败';
      });
    });
  } else {
    projectionControl.addEventListener('change', () => setProjectionEnabled(projectionControl.checked));
    layoutControl?.addEventListener('change', () => {
      if (isKeyboardLayout(layoutControl.value)) setKeyboardLayout(layoutControl.value);
    });
    characters.addEventListener('change', () => selectCharacter(syncCharacter()));
  }

  let selectedCharacter = character;
  let characterSwitch: { to: Character; startedAt: number } | null = null;
  let gazeKey: KeyPlacement | undefined;
  let entranceStartedAt: number | null = performance.now();
  let hideStartedAt: number | null = null;
  function isHidden(): boolean {
    return document.hidden || !windowVisible;
  }
  if (isHidden()) entranceStartedAt = null;

  const inputs = new Map<string, KeyMotion>();
  const motions = new Map<KeyPlacement, KeyMotion>();
  const mouseButtons: Record<MouseButton, MouseButtonMotion> = {
    left: { held: false, progress: 0, completingTap: false },
    right: { held: false, progress: 0, completingTap: false },
    middle: { held: false, progress: 0, completingTap: false },
  };
  const mouseClickEffects: MouseClickEffect[] = [];
  const left: HandMotion = { target: null, pose: null, from: null, travel: 1 };
  const right: HandMotion = { ...left };
  const headRub: HeadRubMotion = { x: 0, y: 0, amount: 0 };
  const cheekPinch: CheekPinchMotion = {
    x: 0, y: 0, amount: 0, returning: false, returnElapsedMs: 450, returnX: 0, returnY: 0,
  };
  let headHitArea: HeadHitArea | null = null;
  let headRubGesture: HeadRubGesture | null = null;
  let cheekPinchGesture: HeadRubGesture | null = null;
  let pendingKeyTap: PendingKeyTap | null = null;
  let pointer: MousePosition | null = null;
  let nativeMouse = false;
  let mouseIdleTimer: number | undefined;
  let characterPress: {
    pointerId: number; start: MousePosition; point: MousePosition; gesture: 'head' | 'cheek' | null;
  } | null = null;
  let holdTimer: number | undefined;
  let characterTaps = 0;
  let leftMainUntil = -Infinity;
  let rightMainUntil = -Infinity;
  let typingIdleTimer: number | undefined;
  let typingLean = 0;
  let previousTime = 0;
  // 打字频率：保留最近按键时间戳（滚动窗口内计数即“每秒按键数”）。
  const keyTimes: number[] = [];
  let typingStartedAt = -Infinity;   // 当前这段“快速打字”的起始时刻
  let lastKeyPressAt = -Infinity;
  // 最近一次鼠标输入（移动 / 点击 / 滚轮）时间：注视优先级为「鼠标」时，
  // 有鼠标输入则优先看鼠标，否则回落到键盘视线。
  let lastMouseInputAt = -Infinity;
  // 系统光标在窗口内的归一化坐标（0–1），由 get_cursor_position 轮询刷新。
  let cursorPos: { x: number; y: number } | null = null;
  let cursorPollTimer: number | undefined;
  let cursorPollPending = false;
  let mouseGazeTimer: number | undefined;
  let sweat: { startedAt: number; lastPressAt: number } | null = null;
  let sweatIdleTimer: number | undefined;
  let lastActivityAt = performance.now();
  let activeIdle: { kind: IdleKind; startedAt: number; manual?: boolean } | null = null;
  let lockedIdle: { startedAt: number; durationMs: number } | null = null;
  let idleExit: IdleExit | null = null;
  let pendingSleep = false;
  let lastLongIdle: LongIdleKind | null = null;
  let lastShortIdleEndedAt = -Infinity;
  let shortIdleAttemptedForAt = -1;
  let shortIdleDelayMs = randomShortIdleDelay();
  let idleTimer: number | undefined;
  let idleTimerAt = Infinity;
  let fishingFrameVisible = false;
  let restReminder: RestReminder | null = null;
  let restDueAt = Infinity;
  let restTimer: number | undefined;

  function clearRestTimer(): void {
    window.clearTimeout(restTimer);
    restTimer = undefined;
  }

  function armRestTimer(at: number): void {
    clearRestTimer();
    if (!Number.isFinite(at) || isHidden() || exitStartedAt !== null) return;
    const delay = Math.min(2_147_483_647, Math.max(1, Math.ceil(at - performance.now())));
    restTimer = window.setTimeout(() => {
      restTimer = undefined;
      if (performance.now() < at) armRestTimer(at);
      else render();
    }, delay);
  }

  function restartRestTimer(now: number): void {
    restDueAt = restPreferences.enabled ? now + restPreferences.minutes * 60_000 : Infinity;
    armRestTimer(restDueAt);
  }

  function finishRestReminder(now: number): void {
    if (!restReminder) return;
    restReminder = null;
    restButton.hidden = true;
    restartRestTimer(now);
  }

  function dismissRestReminder(now: number, stretch: boolean): void {
    if (restReminder?.phase !== 'rubbing' || activeIdle?.kind !== 'cheekRub') return;
    restReminder = { phase: 'closing', rubbingElapsedMs: now - activeIdle.startedAt, stretch };
    restButton.hidden = true;
    clearRestTimer();
    beginIdleExit(now);
    scheduleMotion();
  }

  function advanceRestReminder(now: number): boolean {
    if (isHidden() || exitStartedAt !== null || entranceStartedAt !== null) return false;
    if (restReminder?.phase === 'rubbing' && activeIdle?.kind === 'cheekRub') {
      if (restReminder.respondBy === null) {
        if (now - activeIdle.startedAt >= restReminderButtonDelayMs) {
          restReminder.respondBy = now + restReminderResponseMs;
          restButton.hidden = false;
          armRestTimer(restReminder.respondBy);
        }
      } else if (now >= restReminder.respondBy) {
        dismissRestReminder(now, false);
        return true;
      }
      return false;
    }
    if (restReminder) {
      if (activeIdle || idleExit) return false;
      if (restReminder.phase === 'closing' && restReminder.stretch) {
        restReminder = { phase: 'stretching' };
        startIdle('stretch', now, true, false);
        scheduleIdleTick(now);
        scheduleMotion();
        return true;
      }
      finishRestReminder(now);
      return false;
    }
    if (now < restDueAt || characterSwitch || selectedCharacter !== character || idleExit
      || isManualInteractionActive() || headRubGesture || cheekPinchGesture || pendingKeyTap) return false;
    if (activeIdle) {
      beginIdleExit(now);
    } else {
      restDueAt = Infinity;
      restReminder = { phase: 'rubbing', respondBy: null };
      stopCheekPinch(true);
      clearInput(true, true);
      startIdle('cheekRub', now, true, false);
      armRestTimer(now + restReminderButtonDelayMs);
      scheduleIdleTick(now);
    }
    scheduleMotion();
    return true;
  }

  function setRestPreferences(next = defaultRestReminder): void {
    if (restPreferences.enabled === next.enabled && restPreferences.minutes === next.minutes
      && restPreferences.condition === next.condition) return;
    restPreferences = next;
    const now = performance.now();
    if (!restReminder) restartRestTimer(now);
    else if (!next.enabled && restReminder.phase === 'rubbing') dismissRestReminder(now, false);
    else if (!next.enabled && restReminder.phase === 'closing') restReminder.stretch = false;
  }

  restButton.addEventListener('click', () => {
    if (restReminder?.phase !== 'rubbing' || restReminder.respondBy === null) return;
    const now = performance.now();
    dismissRestReminder(now, now < restReminder.respondBy);
    render();
  });
  for (const event of ['pointerenter', 'pointerleave', 'pointerdown', 'pointerup', 'focus', 'blur']) {
    restButton.addEventListener(event, () => {
      if (!restButton.hidden) scheduleMotion();
    });
  }

  function clearKeyProjections(): void {
    if (canvasProjections.length) {
      clearCanvasKeyProjections(canvasProjections);
      if (!isHidden()) queueMicrotask(render);
    }
    clearDomKeyProjections(projectionLayer);
  }

  function clearMouseClickEffects(recentMs?: number): void {
    if (!mouseClickEffects.length) return;
    if (recentMs === undefined) {
      mouseClickEffects.length = 0;
      return;
    }
    const cutoff = performance.now() - recentMs;
    for (let index = mouseClickEffects.length - 1; index >= 0; index--) {
      if (mouseClickEffects[index].startedAt >= cutoff) mouseClickEffects.splice(index, 1);
    }
  }

  function hasHeldMouseButton(): boolean {
    return mouseButtons.left.held || mouseButtons.right.held || mouseButtons.middle.held;
  }

  function resetMouseButtons(immediate = false): void {
    for (const button of mouseButtonOrder) {
      const motion = mouseButtons[button];
      motion.held = false;
      motion.completingTap = false;
      if (immediate) {
        motion.progress = 0;
        workstation.mouseButtons[button] = 0;
      }
    }
  }

  function setProjectionEnabled(enabled: boolean): void {
    projectionEnabled = enabled;
    if (!enabled) {
      clearKeyProjections();
      clearMouseClickEffects();
    }
  }

  function applyProjectionHeight(percent: number): void {
    projectionHeight = percent;
    // CSS 光柱与浮起键帽的升起高度按百分比缩放（100% = 原设计高度）。
    projectionLayer.style.setProperty('--projection-scale', String(percent / 100));
    // 画布路径的浮起高度从本帧起使用新值。
    scheduleMotion();
  }

  function setKeyboardLayout(next: KeyboardLayout): void {
    if (workstation.keyboardLayout === next) return;
    const prevHome = mouseHomeFor(workstation.keyboardLayout);
    const nextHome = mouseHomeFor(next);
    workstation.keyboardLayout = next;
    mouse.x = Math.max(nextHome.x - 10, Math.min(nextHome.x + 10, mouse.x + (nextHome.x - prevHome.x)));
    inputs.clear();
    motions.clear();
    depths.clear();
    gazeKey = undefined;
    finishKeyTap(false);
    clearKeyProjections();
    clearMouseClickEffects();
    if (left.target === 'mouse') left.from = null;
    else updateHand(left, null, 0);
    updateHand(right, null, 0);
    clearTypingIdle();
    scheduleMotion();
  }

  function fishingMotionAt(now: number): FishingMotion | null {
    if (activeIdle?.kind === 'fishing') {
      const elapsedMs = now - activeIdle.startedAt;
      return { elapsedMs, amount: Math.min(1, elapsedMs / fishingEnterMs) };
    }
    if (idleExit?.kind !== 'fishing') return null;
    const remaining = 1 - (now - idleExit.at) / fishingExitMs;
    if (remaining <= 0) {
      idleExit = null;
      return null;
    }
    const { elapsedMs } = idleExit;
    return { elapsedMs, amount: Math.min(1, elapsedMs / fishingEnterMs) * remaining };
  }

  function isFishingVisible(fishing: FishingMotion | null): fishing is FishingMotion {
    return fishing !== null && fishing.amount > 0;
  }

  function currentDeskIdleAt(now: number): DeskIdlePose | null {
    if (activeIdle && activeIdle.kind !== 'fishing') {
      return deskIdlePoseAt(activeIdle.kind, now - activeIdle.startedAt, character);
    }
    if (idleExit?.kind === 'desk') {
      const pose = deskIdleExitPoseAt(idleExit.from, now - idleExit.at);
      if (!pose) idleExit = null;
      return pose;
    }
    return null;
  }

  function pickLongIdle(now: number): IdleKind {
    // 深夜（23:00–05:00）满 2 分钟或持续无操作满 8 分钟直接趴睡；常规时段在摸鱼与偷偷玩手机间轮换。
    if (isLateNight() || now - lastActivityAt >= deepSleepIdleMs) return 'sleep';
    const next: LongIdleKind = lastLongIdle
      ? (lastLongIdle === 'fishing' ? 'phone' : 'fishing')
      : (Math.random() < 0.5 ? 'fishing' : 'phone');
    lastLongIdle = next;
    return next;
  }

  function nextShortIdleAt(): number {
    if (shortIdleAttemptedForAt === lastActivityAt) return Infinity;
    return Math.max(lastActivityAt + shortIdleDelayMs, lastShortIdleEndedAt + shortIdleCooldownMs);
  }

  function nextIdleWaitMs(now: number): number {
    return Math.min(lastActivityAt + idleDelayMs, nextShortIdleAt()) - now;
  }

  function idleDurationMs(kind: IdleKind): number {
    // 长动作（摸鱼/玩手机）本身是循环的，手动触发时给一个明确的播放时长。
    if (isShortIdle(kind)) return shortIdleActions[kind].durationMs;
    return kind === 'fishing' ? 6_000 : 7_500;
  }

  function startIdle(kind: IdleKind, now: number, manual = false, locked = manual): void {
    activeIdle = manual ? { kind, startedAt: now, manual: true } : { kind, startedAt: now };
    // 短动作的 durationMs 已含入场时间，长动作再补上入场，避免多播。
    const durationMs = isShortIdle(kind)
      ? idleDurationMs(kind)
      : idleDurationMs(kind) + idleEnterDuration(kind);
    // 仅「用户手动触发的随机动作」用固定时长锁住；休息提醒自有计时与响应流程，不套 lockedIdle。
    lockedIdle = locked ? { startedAt: now, durationMs } : null;
    if ((kind === 'fishing' || kind === 'phone') && restPreferences.enabled && restPreferences.condition === 'noFishing') {
      restartRestTimer(now);
    }
    pendingSleep = false;
    clearKeyProjections();
    clearMouseClickEffects();
    updateSceneLabel();
    status.textContent = restReminder?.phase === 'rubbing' ? restReminderAnnouncement : `${character}${idleDescriptions[kind]}`;
  }

  function endLockedIdle(now: number): void {
    if (!lockedIdle) return;
    beginIdleExit(now);
    scheduleIdleTick(now);
    scheduleMotion();
  }

  // 键盘打断主动触发的动作：立即收起动作（不走退场动画），让按键马上得到反馈。
  // 以「是否有手动动作在进行」为准（activeIdle.manual / 手动退场 / lockedIdle 任一），
  // 避免 lockedIdle 与手动状态不同步时打断失效。
  function interruptManualAction(): boolean {
    if (!lockedIdle && !isManualInteractionActive()) return false;
    lockedIdle = null;
    activeIdle = null;
    idleExit = null;
    pendingSleep = false;
    clearKeyProjections();
    clearMouseClickEffects();
    updateSceneLabel();
    scheduleIdleTick(performance.now());
    scheduleMotion();
    return true;
  }

  function beginIdleExit(now: number, queueSleep = false, keepManual = true): void {
    if (!activeIdle) return;
    lockedIdle = null;
    const elapsedMs = now - activeIdle.startedAt;
    const manual = keepManual && Boolean(activeIdle.manual);
    if (isShortIdle(activeIdle.kind)) lastShortIdleEndedAt = now;
    if (activeIdle.kind === 'fishing') {
      idleExit = { kind: 'fishing', at: now, elapsedMs };
    } else {
      const from = deskIdlePoseAt(activeIdle.kind, elapsedMs, character);
      idleExit = from ? { kind: 'desk', at: now, from, ...(manual ? { manual: true } : {}) } : null;
    }
    const previousText = `${character}${idleDescriptions[activeIdle.kind]}`;
    activeIdle = null;
    pendingSleep = queueSleep;
    if (status.textContent === previousText || status.textContent === restReminderAnnouncement) status.textContent = '';
    updateSceneLabel();
  }

  function armIdleTimer(now: number, waitMs: number): void {
    const delay = Math.max(1, Math.ceil(waitMs));
    idleTimerAt = now + delay;
    idleTimer = window.setTimeout(updateIdleScene, delay);
  }

  function scheduleIdleTick(now: number): void {
    window.clearTimeout(idleTimer);
    idleTimer = undefined;
    idleTimerAt = Infinity;
    if (isHidden() || entranceStartedAt !== null || exitStartedAt !== null || hideStartedAt !== null) return;

    if (!activeIdle) {
      if (pendingSleep || idleExit) return;
      armIdleTimer(now, nextIdleWaitMs(now));
      return;
    }

// 休息提醒的揉脸阶段由它自己的标题帧节奏驱动，优先于手动锁定时长。
    if (restReminder?.phase === 'rubbing') {
      const elapsed = now - activeIdle.startedAt;
      const titleWait = reducedMotion.matches ? Infinity : restReminderTitleFrameMs - elapsed % restReminderTitleFrameMs;
      const nextFrameAt = now + Math.min(deskIdleFrameMs, titleWait);
      const time = performance.now();
      armIdleTimer(time, nextFrameAt - time);
      return;
    }

    // 手动触发的随机动作按固定时长播放，到点自动结束；期间不插播其他待机。
    if (lockedIdle) {
      const remaining = lockedIdle.startedAt + lockedIdle.durationMs - now;
      if (remaining <= 0) {
        endLockedIdle(now);
        return;
      }
      const elapsed = now - activeIdle.startedAt;
      const enterMs = idleEnterDuration(activeIdle.kind);
      const frameWait = elapsed < enterMs
        ? Math.min(enterMs - elapsed, deskIdleFrameMs)
        : activeIdle.kind === 'fishing' ? fishingFrameMs : deskIdleFrameMs;
      armIdleTimer(now, Math.min(frameWait, remaining));
      return;
    }

    if (isShortIdle(activeIdle.kind)) {
      const action = shortIdleActions[activeIdle.kind];
      const elapsed = now - activeIdle.startedAt;
      const remaining = action.durationMs - elapsed;
      if (remaining <= 0) {
        beginIdleExit(now);
        scheduleMotion();
        return;
      }
      if ('nextFrameIn' in action) {
        armIdleTimer(now, action.nextFrameIn(elapsed));
        return;
      }
      const enterMs = deskIdleEnterMs[activeIdle.kind];
      if (elapsed < enterMs) scheduleMotion();
      const wait = elapsed < enterMs ? enterMs - elapsed : deskIdleFrameMs;
      armIdleTimer(now, Math.min(wait, remaining));
      return;
    }

    const deepSleepRemaining = activeIdle.kind !== 'sleep' ? lastActivityAt + deepSleepIdleMs - now : Infinity;
    if (deepSleepRemaining <= 0) {
      beginIdleExit(now, true);
      scheduleMotion();
      return;
    }

    const elapsed = now - activeIdle.startedAt;
    const enterMs = idleEnterDuration(activeIdle.kind);
    if (elapsed < enterMs) scheduleMotion();
    const wait = elapsed < enterMs
      ? enterMs - elapsed
      : activeIdle.kind === 'fishing'
        ? fishingFrameMs - (elapsed - fishingCycleStartMs + fishingEntryOffsetMs) % fishingFrameMs
        : deskIdleFrameMs;
    armIdleTimer(now, Math.min(wait, deepSleepRemaining));
  }

  function render(): void {
    drawFrame();
    syncPassThroughHover();
    if (frameBuffer) {
      if (canvasProjections.length) {
        ctx.save();
        ctx.setTransform(canvas.width / scene.width, 0, 0, canvas.height / scene.height, 0, 0);
        drawCanvasKeyProjections(ctx, canvasProjections, performance.now(), projectionHeight / 100);
        ctx.restore();
      }
      // Replace the entire visible bitmap, including transparent pixels.
      displayContext.drawImage(frameBuffer, 0, 0);
      queueNativeFrame();
    }
  }

  function queueNativeFrame(): void {
    if (!tauri || !frameBuffer || !nativeFrameEnabled || isHidden()) return;
    nativeFrameDirty = true;
    if (nativeFrameTimer !== undefined || nativeFramePending) return;

    nativeFrameTimer = window.setTimeout(() => {
      nativeFrameTimer = undefined;
      void sendNativeFrame();
    }, 1000 / 30);
  }

  async function sendNativeFrame(): Promise<void> {
    if (!tauri || !frameBuffer || !nativeFrameDirty) return;
    nativeFrameDirty = false;
    nativeFramePending = true;
    try {
      const { width, height } = frameBuffer;
      const rgba = ctx.getImageData(0, 0, width, height).data;
      const packet = new Uint8Array(9 + rgba.length);
      const header = new DataView(packet.buffer);
      header.setUint32(0, width, true);
      header.setUint32(4, height, true);
      header.setUint8(8, sceneOpacity);
      packet.set(rgba, 9);
      await tauri.core.invoke('present_pet_frame', packet.buffer);
      nativeFrameVisible = true;
    } catch (error) {
      nativeFrameEnabled = false;
      console.error('呈现桌宠帧失败', error);
      if (nativeFrameVisible) {
        void tauri.core.invoke('present_pet_frame', new ArrayBuffer(0)).catch(console.error);
      }
    } finally {
      nativeFramePending = false;
      if (nativeFrameDirty) queueNativeFrame();
    }
  }

  // 注视优先级为「鼠标」且最近有鼠标输入时，视线转向系统光标所在位置；
  // 没有鼠标输入（或仅键盘输入）时回落到按键朝向的默认视线。
  // 返回头部局部坐标下的视线偏移；键盘优先 / 鼠标不活跃时返回 undefined。
  function mouseGazeOffset(now: number): { x: number; y: number } | undefined {
    if (gazePriority !== 'mouse') return undefined;
    if (now - lastMouseInputAt > mouseGazeHoldMs) return undefined;
    // 动作播放期间视线由动作帧主导，不再跟随系统光标。
    if (isActionPoseActive()) return undefined;
    const head = headHitArea?.transform;
    if (!head) return undefined;
    // 光标归一化坐标 → 场景坐标（0–1 可越出窗口），再换到头部局部坐标。
    const target = cursorPos ?? { x: mouse.x / scene.width, y: mouse.y / scene.height };
    const sceneX = target.x * scene.width;
    const sceneY = target.y * scene.height;
    const local = head.inverse().transformPoint(new DOMPoint(
      sceneX * canvas.width / scene.width,
      sceneY * canvas.height / scene.height,
    ));
    const dx = local.x - 111;
    const dy = local.y - 109;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return { x: 0, y: 0 };
    // 瞳孔偏移上限（局部单位）：方向锁定鼠标，幅度随距离增大后收敛到上限。
    const amount = 5 * Math.min(1, dist / 80);
    return { x: (dx / dist) * amount, y: (dy / dist) * amount };
  }

  function drawFrame(): void {
    const now = performance.now();
    if (frameBuffer) ctx.reset?.();
    ctx.setTransform(canvas.width / scene.width, 0, 0, canvas.height / scene.height, 0, 0);
    ctx.clearRect(0, 0, scene.width, scene.height);
    if (dragStartedAt !== null) {
      headHitArea = null;
      drawHangFrame(ctx, character, now - dragStartedAt);
      return;
    }
    if (exitStartedAt !== null) {
      const elapsed = Math.min(now - exitStartedAt, exitMs);
      headHitArea = null;
      fishingFrameVisible = false;
      drawExit(ctx, elapsed, character, workstation);
      return;
    }
    // 隐藏动画：倒放出场动画（从正常坐姿钻回键盘后面），左上角显示「拜拜~」。
    if (hideStartedAt !== null) {
      const elapsed = now - hideStartedAt;
      if (elapsed < entranceMs) {
        headHitArea = null;
        fishingFrameVisible = false;
        drawEntrance(ctx, entranceMs - elapsed, character, workstation, false);
        drawFarewellText(ctx, elapsed);
        return;
      }
      // 倒放播完，通知 Rust 真正隐藏窗口。
      hideStartedAt = null;
      void tauri?.core.invoke('hide_pet_window').catch((error: unknown) => {
        console.error('隐藏桌宠失败', error);
      });
      return;
    }
    if (entranceStartedAt !== null) {
      const elapsed = now - entranceStartedAt;
      if (elapsed < entranceMs) {
        headHitArea = null;
        fishingFrameVisible = false;
        drawEntrance(ctx, elapsed, character, workstation);
        return;
      }
      endEntrance(now);
    }
    updateCharacterSwitch(now);
    // 停手后先保持满汗/满眉 sweatHoldMs，再进入消退阶段：淡出平滑降透明度，擦汗抬臂抹掉汗滴。
    const sinceLastPress = sweat ? now - sweat.lastPressAt : 0;
    const wipeActive = !!sweat && sweatWipeEnabled && sinceLastPress >= sweatHoldMs;
    const fadeProgress = sweat
      ? Math.min(1, Math.max(0, (sinceLastPress - sweatHoldMs) / sweatFadeMs))
      : 0;
    // 擦汗进度从消退阶段起点开始推进。
    const wipeProgress = wipeActive
      ? Math.min(1, Math.max(0, (sinceLastPress - sweatHoldMs) / wipeDurationMs))
      : 0;
    // 擦汗开启时由擦拭末段甩飞汗滴；否则固定使用平滑淡出。
    const sweatOpacity = sweat ? (wipeActive ? 1 : 1 - smoothStep(fadeProgress)) : 0;
    const browRelaxProgress = sweat
      ? Math.min(1, Math.max(0, (sinceLastPress - sweatHoldMs) / browRelaxMs))
      : 0;
    const browIntensity = Math.min(1, Math.max(0, (now - (sweat?.startedAt ?? now)) / typingBrowRampMs))
      * (1 - smoothStep(browRelaxProgress));
    const sweatMotion = sweat && {
      elapsedMs: now - sweat.startedAt,
      opacity: sweatOpacity,
      browAlpha: browIntensity,
      wipe: wipeActive ? wipeProgress : undefined,
    };
    let fishing = fishingMotionAt(now);
    let deskIdle = currentDeskIdleAt(now);
    if (advanceRestReminder(now)) {
      fishing = fishingMotionAt(now);
      deskIdle = currentDeskIdleAt(now);
    }
    if (!fishing && !deskIdle && !activeIdle && pendingSleep && !characterSwitch && !isHidden()) {
      startIdle('sleep', now);
      deskIdle = currentDeskIdleAt(now);
      scheduleIdleTick(now);
    }
    const amount = isFishingVisible(fishing) ? fishing.amount : 0;
    // 鼠标优先且有鼠标输入时朝向固定为左（转头交给瞳孔视线），无鼠标输入时回到按键朝向。
    const mouseGazeActive = isMouseGazeActive(now);
    const facing = mouseGazeActive
      ? 'left'
      : gazeKey ? keyPosition(gazeKey, workstation.devicesFacePet).facing : 'left';
    const gazeOffset = mouseGazeOffset(now);
    if (characterSwitch) {
      headHitArea = null;
      fishingFrameVisible = false;
      drawCharacterSwitch(ctx, now - characterSwitch.startedAt, character, characterSwitch.to, facing, workstation);
      return;
    }
    if (cheekPinch.amount > 0) {
      fishingFrameVisible = false;
      headHitArea = drawCheekPinchFrame(ctx, workstation, character, cheekPinch);
      return;
    }
    fishingFrameVisible = amount >= fishingHandoff;
    if (deskIdle?.kind === 'makeup') {
      headHitArea = drawMakeupFrame(ctx, workstation, deskIdle.pose);
      return;
    }
    if (deskIdle?.kind === 'cheekRub') {
      const reminder = restReminder;
      const exit = reminder?.phase === 'closing' && idleExit?.kind === 'desk' && idleExit.from.kind === 'cheekRub'
        ? { elapsed: now - idleExit.at, duration: cheekRubExitDuration(idleExit.from.pose) }
        : null;
      const offset = reminder?.phase === 'rubbing' ? restReminderSceneOffset
        : exit ? restReminderSceneOffset * (1 - smoothStep(exit.elapsed / exit.duration)) : 0;
      ctx.save();
      ctx.translate(0, offset);
      headHitArea = drawCheekRubFrame(ctx, workstation, character, deskIdle.pose);
      ctx.restore();
      if (reminder?.phase === 'rubbing' && activeIdle) {
        drawRestReminderTitle(ctx, now - activeIdle.startedAt, reducedMotion.matches);
        if (reminder.respondBy !== null) {
          const bubbleElapsed = now - reminder.respondBy + restReminderResponseMs;
          drawRestReminderButton(ctx, restButton, reducedMotion.matches, bubbleElapsed);
        }
      } else if (reminder?.phase === 'closing' && exit) {
        drawRestReminderTitle(ctx, reminder.rubbingElapsedMs + exit.elapsed, reducedMotion.matches, exit.elapsed);
      }
      return;
    }
    if (deskIdle?.kind === 'stretch') {
      const { artwork, chairMs } = deskIdle.pose;
      const chair = stretchChairMotion(chairMs);
      headHitArea = artwork
        ? drawStretchFrame(ctx, workstation, character, artwork, chair)
        : drawBearScene(ctx, left.pose, right.pose, workstation, character, facing, headRub, sweatMotion, chair, 1, undefined, false, gazeOffset);
      if (!artwork) drawMouseClickEffects(ctx, mouseClickEffects, character === '一二', now, scene.width);
      return;
    }
    if (!fishing || amount === 0) {
      headHitArea = drawBearScene(ctx, left.pose, right.pose, workstation, character, facing, headRub, sweatMotion,
        undefined, 1, deskIdle, false, gazeOffset, typingLean);
      drawMouseClickEffects(ctx, mouseClickEffects, character === '一二', now, scene.width);
      return;
    }

    if (fishingFrameVisible) {
      const entryTime = fishingEntryFrame * fishingFrameMs;
      const elapsed = entryTime + fishingEntryOffsetMs + Math.max(0, fishing.elapsedMs - fishingCycleStartMs);
      const titleOpacity = smoothStep((amount - 0.82) / 0.18);
      drawSceneChair(ctx, character, { swivel: 1 });
      headHitArea = drawFishingFrame(ctx, character, elapsed, titleOpacity);
      // 唤醒时先把当前拍鱼动作收回交接帧，再沿同一段坐姿动画返回。
      const exitFrom = Math.min(1, fishing.elapsedMs / fishingEnterMs);
      if (idleExit?.kind === 'fishing' && amount < exitFrom && exitFrom > fishingHandoff) {
        ctx.save();
        ctx.globalAlpha = smoothStep((exitFrom - amount) / (exitFrom - fishingHandoff));
        headHitArea = drawFishingFrame(ctx, character, entryTime, 0);
        ctx.restore();
      }
      return;
    }
    headHitArea = drawBearScene(ctx, left.pose, right.pose, workstation, character, facing,
      headRub, sweatMotion, fishingChairMotion(amount), 1, null, false, gazeOffset, typingLean);
    drawMouseClickEffects(ctx, mouseClickEffects, character === '一二', now, scene.width);
  }

  function syncCharacter(): Character {
    return characters.querySelector<HTMLInputElement>('input:checked')?.value === '布布' ? '布布' : '一二';
  }

  function updateSceneLabel(): void {
    const label = dragStartedAt !== null ? `${character}正被拎起来`
      : exitStartedAt !== null ? `${character}正在蹬桌下班`
      : hideStartedAt !== null ? `${character}正在躲回键盘后`
        : entranceStartedAt !== null ? `${character}正在从键盘后粗现`
          : characterSwitch ? `${character}正在交接给${characterSwitch.to}`
            : cheekPinchGesture ? `${character}正在被捏脸`
              : activeIdle === null ? `${character}坐在键盘和鼠标前` : `${character}${idleDescriptions[activeIdle.kind]}`;
    canvas.setAttribute('aria-label', label);
  }

  // 出场动画只在这里结束：播完、切换角色或窗口隐藏时。
  function endEntrance(now = performance.now()): void {
    if (entranceStartedAt === null) return;
    entranceStartedAt = null;
    lastActivityAt = now;
    updateSceneLabel();
  }

  function updateCharacterSwitch(now: number): void {
    if (!characterSwitch && selectedCharacter === character) return;

    if (!switchSpritesReady()) {
      characterSwitch = null;
      idleExit = null;
      character = selectedCharacter;
      updateSceneLabel();
      status.textContent = `已选择${character}`;
      return;
    }

    if (characterSwitch && now - characterSwitch.startedAt >= characterSwitchMs) {
      character = characterSwitch.to;
      characterSwitch = null;
      updateSceneLabel();
      status.textContent = `已选择${character}`;
    }
    // 快速切回时先完成当前交接，再按最后一次选择继续。
    if (!characterSwitch && selectedCharacter !== character && !currentDeskIdleAt(now)
      && !isFishingVisible(fishingMotionAt(now))) {
      characterSwitch = { to: selectedCharacter, startedAt: now };
      updateSceneLabel();
      status.textContent = `正在切换到${selectedCharacter}`;
    }
  }

  function updateIdleScene(): void {
    window.clearTimeout(idleTimer);
    idleTimer = undefined;
    idleTimerAt = Infinity;
    if (isHidden() || entranceStartedAt !== null || exitStartedAt !== null || hideStartedAt !== null) return;

    const now = performance.now();
    if (activeIdle === null) {
      if (pendingSleep || idleExit) {
        scheduleMotion();
        return;
      }
      if (advanceRestReminder(now)) {
        render();
        return;
      }
      // 移动鼠标时只记录时间，等到原来的定时器到期再按最新活动时间计算下一步。
      if (now >= lastActivityAt + idleDelayMs) {
        startIdle(pickLongIdle(now), now);
      } else if (now >= nextShortIdleAt()) {
        shortIdleAttemptedForAt = lastActivityAt;
        shortIdleDelayMs = randomShortIdleDelay();
        if (Math.random() < shortIdleTriggerChance) {
          startIdle(pickShortIdle(character), now);
        } else {
          scheduleIdleTick(now);
          return;
        }
      } else {
        scheduleIdleTick(now);
        return;
      }
    }
    render();
    scheduleIdleTick(now);
  }

  function isManualInteractionActive(): boolean {
    return Boolean(activeIdle?.manual || (idleExit?.kind === 'desk' && idleExit.manual));
  }

  function triggerInteraction(kind: ShortIdleKind): void {
    if (exitStartedAt !== null || isHidden() || characterSwitch) return;
    const action = shortIdleActions[kind];
    if ('ready' in action && !action.ready(character)) return;
    const now = performance.now();
    endEntrance(now);
    finishRestReminder(now);
    stopCheekPinch(true);
    resetInput(true, true);
    idleExit = null;
    lastActivityAt = now;
    startIdle(kind, now, true);
    render();
    scheduleIdleTick(now);
    scheduleMotion();
  }

  function recordActivity(): void {
    if (inputEnabled) wakeFromIdle();
  }

  // 记录鼠标输入时间，用于「注视优先级：鼠标」时判定是否优先注视光标。
  function noteMouseInput(): void {
    lastMouseInputAt = performance.now();
    refreshCursorPoll();
    scheduleMotion();
    // 鼠标停止后，在保持窗口结束时让画面回落到键盘朝向并停掉轮询。
    window.clearTimeout(mouseGazeTimer);
    mouseGazeTimer = window.setTimeout(() => {
      mouseGazeTimer = undefined;
      refreshCursorPoll();
      scheduleMotion();
    }, mouseGazeHoldMs + 30);
  }

  function isMouseGazeActive(now: number): boolean {
    return gazePriority === 'mouse' && now - lastMouseInputAt <= mouseGazeHoldMs;
  }

  // 是否处于动作 / 手势姿态：视线与朝向交给动作帧，不再跟随系统光标。
  // 光标轮询本身不受影响（仍按鼠标输入保持窗口运行），只关闭「看向鼠标」。
  function isActionPoseActive(): boolean {
    return activeIdle !== null
      || idleExit !== null
      || dragStartedAt !== null
      || characterSwitch !== null
      || entranceStartedAt !== null
      || cheekPinch.amount > 0
      || headRubGesture !== null
      || cheekPinchGesture !== null
      || headRub.amount > 0.02;
  }

  // 鼠标优先且仍处于鼠标输入保持窗口内时轮询光标；其余时间停掉轮询以省资源。
  function refreshCursorPoll(): void {
    const shouldPoll = isMouseGazeActive(performance.now()) && !isHidden() && !!tauri;
    if (!shouldPoll) {
      window.clearInterval(cursorPollTimer);
      cursorPollTimer = undefined;
      return;
    }
    if (cursorPollTimer !== undefined) return;
    cursorPollTimer = window.setInterval(() => {
      if (cursorPollPending || !tauri) return;
      cursorPollPending = true;
      void tauri.core.invoke<{ x: number; y: number } | null>('get_cursor_position')
        .then((position) => {
          const moved = !position || !cursorPos
            || position.x !== cursorPos.x || position.y !== cursorPos.y;
          cursorPos = position;
          // 光标变化时重绘，让瞳孔持续跟随；静止时不再触发新帧。
          if (moved) scheduleMotion();
        })
        .catch(() => { cursorPos = null; })
        .finally(() => { cursorPollPending = false; });
    }, cursorPollMs);
  }

  function wakeFromIdle(force = false): void {
    const now = performance.now();
    lastActivityAt = now;
    if (!force && isManualInteractionActive()) return;
    pendingSleep = false;
    if (activeIdle !== null) {
      beginIdleExit(now, false, false);
      scheduleIdleTick(now);
      scheduleMotion();
      return;
    }
    if (!idleExit && idleTimer !== undefined && idleTimerAt > now + nextIdleWaitMs(now)) {
      scheduleIdleTick(now);
    }
  }

  function selectCharacter(next: Character): void {
    if (selectedCharacter === next) return;
    endEntrance();
    finishRestReminder(performance.now());
    wakeFromIdle(true);
    if (stopHeadRub()) scheduleMotion();
    if (stopCheekPinch(true)) scheduleMotion();
    finishKeyTap(false);
    canvas.classList.remove('head-rub-hover');
    selectedCharacter = next;
    clearKeyProjections();
    clearMouseClickEffects();
    render();
    if (characterSwitch) scheduleMotion();
  }

  function resizeCanvas(): void {
    const box = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(box.width * scale));
    const height = Math.max(1, Math.round(box.height * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    if (frameBuffer) {
      if (frameBuffer.width !== width) frameBuffer.width = width;
      if (frameBuffer.height !== height) frameBuffer.height = height;
      // Assigning canvas width or height resets the display context state.
      displayContext.globalCompositeOperation = 'copy';
    }
    lastHoverCheckAt = -Infinity;
    render();
  }

  function keyForMousePaw(mouseActive: boolean): KeyMotion | null {
    let target: KeyMotion | null = null;
    // 右爪在画面左侧。交给鼠标后，按键剩余的回弹不再抢回这只爪。
    for (const motion of motions.values()) {
      if (keyHand(motion.key, workstation.devicesFacePet, motion.expandedMousePaw) !== 'left') continue;
      const finishingRelease = !mouseActive && left.target === motion.key;
      if (motion.holds > 0 || motion.completingTap || motion.progress > keyReleaseForMouse || finishingRelease) {
        target = motion;
      }
    }
    return target;
  }

  function updateScene(seconds: number, immediate = false): boolean {
    const { devicesFacePet, keyboardLayout } = workstation;
    // 动作播放期间双爪回待机：不搭在键鼠上，避免抠鼻 / 吹口哨等动作里手还抓着鼠标。
    // 只锁 activeIdle：动作退场（idleExit）期间放开，让打字能立即得到手部反馈。
    const pawsBusy = activeIdle !== null;
    const mouseActive = !pawsBusy && (mouseIdleTimer !== undefined || hasHeldMouseButton());
    workstation.mouseButtons.left = mouseButtons.left.progress;
    workstation.mouseButtons.right = mouseButtons.right.progress;
    workstation.mouseButtons.middle = mouseButtons.middle.progress;
    const leftKeyMotion = pawsBusy ? null : keyForMousePaw(mouseActive);
    let leftTarget = keyTarget(leftKeyMotion, devicesFacePet, keyboardLayout);
    let rightTarget: KeyMotion | null = null;
    let activeKey: KeyPlacement | undefined;
    depths.clear();
    for (const [key, motion] of motions) {
      // 顺序按最近一次按下更新。每只爪优先照顾自己这侧最后按的键。
      if (!pawsBusy && keyHand(key, devicesFacePet, motion.expandedMousePaw) === 'right') rightTarget = motion;
      if (motion.holds > 0 || motion.completingTap) activeKey = key;
      const depth = pressDepthAt(motion.progress);
      if (depth > 0) depths.set(key, depth);
    }
    // 松键回弹时保持原朝向，避免在连续敲键之间闪回左侧。
    if (activeKey || motions.size === 0) gazeKey = activeKey;

    let mouseMoving = false;
    if (!leftTarget && (mouseActive || left.target === 'mouse')) {
      const goal = mouseActive ? 1 : 0;
      const swing = approach(left.pose?.swing ?? 0, goal, immediate ? 1 : 1 - Math.exp(-18 * seconds), 0.004);
      mouseMoving = swing !== goal;
      if (swing > 0) {
        const clickPress = Math.max(
          workstation.mouseButtons.left,
          workstation.mouseButtons.right,
          workstation.mouseButtons.middle,
        );
        leftTarget = {
          id: 'mouse',
          pose: {
            aim: mouseGripPoint(mouse, devicesFacePet, workstation.mouseButtons),
            swing,
            pressDepth: clickPress * 0.25,
            mouseGrip: 1,
          },
        };
      }
    }
    const leftMoving = updateHand(left, leftTarget, seconds);
    const rightMoving = updateHand(right, keyTarget(rightTarget, devicesFacePet, keyboardLayout), seconds);
    let typingGoal = 0;
    if (!pawsBusy && !mouseActive && !headRubGesture && !cheekPinchGesture) {
      const now = performance.now();
      const leftMain = leftKeyMotion ? isMainTypingKey(leftKeyMotion.key) : leftMainUntil > now;
      const rightMain = rightTarget ? isMainTypingKey(rightTarget.key) : rightMainUntil > now;
      if (leftMain && rightMain) typingGoal = 1;
    }
    const typingBlend = immediate ? 1 : 1 - Math.exp(-(typingGoal > typingLean ? 12 : 8) * seconds);
    typingLean = approach(typingLean, typingGoal, typingBlend, 0.004);
    const typingMoving = typingLean !== typingGoal;
    const rubX = headRubGesture?.offset.x ?? 0;
    const rubY = headRubGesture?.offset.y ?? 0;
    const rubAmount = headRubGesture ? 1 : 0;
    const rubBlend = immediate ? 1 : 1 - Math.exp(-(headRubGesture ? 24 : 16) * seconds);
    headRub.x = approach(headRub.x, rubX, rubBlend, 0.1);
    headRub.y = approach(headRub.y, rubY, rubBlend, 0.1);
    headRub.amount = approach(headRub.amount, rubAmount, rubBlend, 0.006);
    const headMoving = headRub.x !== rubX || headRub.y !== rubY || headRub.amount !== rubAmount;
    const pinchX = cheekPinchGesture?.offset.x ?? 0;
    const pinchY = cheekPinchGesture?.offset.y ?? 0;
    const pinchAmount = cheekPinchGesture ? 1 : 0;
    if (cheekPinchGesture) {
      cheekPinch.returning = false;
      cheekPinch.returnElapsedMs = 450;
    } else if (cheekPinch.returning) {
      cheekPinch.returnElapsedMs = Math.min(450, cheekPinch.returnElapsedMs + seconds * 1000);
    }
    const pinchDragBlend = immediate ? 1 : 1 - Math.exp(-(cheekPinchGesture ? 24 : 20) * seconds);
    cheekPinch.x = approach(cheekPinch.x, pinchX, pinchDragBlend, 0.1);
    cheekPinch.y = approach(cheekPinch.y, pinchY, pinchDragBlend, 0.1);
    // 松手时先让脸颊顺着回弹落回第 0 帧，再平滑收回待机姿态。
    const settledToRest = cheekPinchGesture !== null || Math.hypot(cheekPinch.x, cheekPinch.y) < 10;
    const pinchAmountBlend = immediate ? 1 : 1 - Math.exp(-(cheekPinchGesture ? 14 : 13) * seconds);
    if (settledToRest) cheekPinch.amount = approach(cheekPinch.amount, pinchAmount, pinchAmountBlend, 0.005);
    if (cheekPinch.amount === 0 && (!cheekPinch.returning || cheekPinch.returnElapsedMs >= 450)) {
      cheekPinch.returning = false;
    }
    const pinchMoving = cheekPinch.x !== pinchX || cheekPinch.y !== pinchY || cheekPinch.amount !== pinchAmount
      || (cheekPinch.returning && cheekPinch.returnElapsedMs < 450);
    render();
    return leftMoving || rightMoving || mouseMoving || typingMoving || headMoving || pinchMoving;
  }

  function animate(time: number): void {
    frameId = null;
    if (isHidden() && exitStartedAt === null) {
      previousTime = 0;
      return;
    }
    const seconds = previousTime === 0 ? 1 / 60 : Math.min((time - previousTime) / 1_000, 0.05);
    previousTime = time;
    let keysMoving = false;

    for (const [key, motion] of motions) {
      const held = motion.holds > 0 ? 1 : 0;
      // 即使在首帧前松手，短敲也会先碰一次键帽，再开始回弹。
      const target = motion.completingTap ? 1 : held;
      const speed = target > motion.progress ? 19 : 17;
      motion.progress += (target - motion.progress) * (1 - Math.exp(-speed * seconds));
      if (motion.completingTap && motion.progress >= minTapProgress) motion.completingTap = false;
      if (!motion.completingTap && Math.abs(held - motion.progress) < 0.005) motion.progress = held;
      if (motion.progress === 0 && !motion.completingTap && !held) motions.delete(key);
      keysMoving ||= motion.completingTap || motion.progress !== held;
    }

    let mouseButtonsMoving = false;
    for (const button of mouseButtonOrder) {
      const motion = mouseButtons[button];
      const held = motion.held ? 1 : 0;
      const target = motion.completingTap ? 1 : held;
      const speed = target > motion.progress ? 26 : 18;
      motion.progress += (target - motion.progress) * (1 - Math.exp(-speed * seconds));
      if (motion.completingTap && motion.progress >= 0.92) motion.completingTap = false;
      if (!motion.completingTap && Math.abs(held - motion.progress) < 0.005) motion.progress = held;
      mouseButtonsMoving ||= motion.completingTap || motion.progress !== held;
    }

    // 拖拽时只绘制悬挂帧，跳过完整场景姿态计算，但仍需每帧 render() 驱动悬挂动画。
    let handsMoving = false;
    if (dragStartedAt !== null) {
      render();
    } else {
      handsMoving = updateScene(seconds);
    }
    const idleEntering = !isHidden() && activeIdle !== null
      && time - activeIdle.startedAt < idleEnterDuration(activeIdle.kind);
    if ((!isHidden() && (canvasProjections.length || mouseClickEffects.length || keysMoving || mouseButtonsMoving || handsMoving || sweat || idleExit || idleEntering || pendingSleep || characterSwitch || entranceStartedAt !== null))
      || hideStartedAt !== null || dragStartedAt !== null
      || (exitStartedAt !== null && performance.now() - exitStartedAt < exitMs)) {
      scheduleMotion();
    }
    else {
      previousTime = 0;
      if (exitStartedAt !== null && performance.now() - exitStartedAt >= exitMs) releaseExitBuffer();
      if (!isHidden() && !activeIdle && !idleExit && !pendingSleep) scheduleIdleTick(performance.now());
    }
  }

  function finishMotion(): void {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    previousTime = 0;
    updateScene(0, true);
    const idleEntering = !isHidden() && activeIdle !== null
      && performance.now() - activeIdle.startedAt < idleEnterDuration(activeIdle.kind);
    if ((!isHidden() && (canvasProjections.length || mouseClickEffects.length || idleExit || idleEntering || pendingSleep || characterSwitch || entranceStartedAt !== null))
      || exitStartedAt !== null) {
      scheduleMotion();
    }
  }

  function scheduleMotion(): void {
    if (isHidden() && exitStartedAt === null) return;
    if (frameId === null) frameId = requestAnimationFrame(animate);
  }

  function updateInput(motion: KeyMotion): void {
    status.textContent = `${character}${motion.holds > 0 ? '按下' : '松开'} ${motion.key.label} 键`;
    scheduleMotion();
  }

  function clearTypingIdle(): void {
    window.clearTimeout(typingIdleTimer);
    typingIdleTimer = undefined;
    leftMainUntil = -Infinity;
    rightMainUntil = -Infinity;
  }

  function noteHandKey(key: KeyPlacement, expandedMousePaw: boolean): void {
    const now = performance.now();
    const until = isMainTypingKey(key) && mouseIdleTimer === undefined && !hasHeldMouseButton() ? now + typingIdleDelayMs : -Infinity;
    if (keyHand(key, workstation.devicesFacePet, expandedMousePaw) === 'left') leftMainUntil = until;
    else rightMainUntil = until;
    window.clearTimeout(typingIdleTimer);
    typingIdleTimer = undefined;
    const nextExpiry = Math.min(
      leftMainUntil > now ? leftMainUntil : Infinity,
      rightMainUntil > now ? rightMainUntil : Infinity,
    );
    if (Number.isFinite(nextExpiry)) {
      typingIdleTimer = window.setTimeout(() => {
        typingIdleTimer = undefined;
        scheduleMotion();
      }, Math.ceil(nextExpiry - now));
    }
  }

  function clearSweat(): void {
    window.clearTimeout(sweatIdleTimer);
    sweatIdleTimer = undefined;
    sweat = null;
  }

  function recordKeyPress(): void {
    const now = performance.now();
    // 停顿超过 SWEAT_BREAK_MS 判定为中断，重新开始一段“快速打字”计时。
    if (now - lastKeyPressAt > SWEAT_BREAK_MS) typingStartedAt = now;
    lastKeyPressAt = now;

    // 滚动窗口内计数 = 当前每秒按键数（丢弃 1 秒前的时间戳）。
    while (keyTimes.length && now - keyTimes[0] > SWEAT_WINDOW_MS) keyTimes.shift();
    keyTimes.push(now);
    const ratePerSec = keyTimes.length;
    const triggered = ratePerSec >= sweatRatePerSec && now - typingStartedAt > sweatDelayMs;

    // 已经进入紧张状态时，任何新按键都会打断擦汗/淡出并重新开始保持计时。
    if (sweat) sweat.lastPressAt = now;
    if (triggered) sweat = { startedAt: sweat?.startedAt ?? now, lastPressAt: now };
    if (!sweat) return;

    window.clearTimeout(sweatIdleTimer);
    sweatIdleTimer = window.setTimeout(() => {
      clearSweat();
      scheduleMotion();
    }, sweatHoldMs + Math.max(sweatFadeMs, sweatWipeEnabled ? wipeDurationMs : 0));
    scheduleMotion();
  }

  function hold(source: string, key: KeyPlacement, fromKeyboard = false): void {
    if (inputs.has(source)) return;
    if (fromKeyboard) recordKeyPress();
    const motion = motions.get(key) ?? { key, holds: 0, progress: 0, completingTap: false, expandedMousePaw: false };
    inputs.set(source, motion);
    if (motion.holds++ > 0) {
      if (fromKeyboard) scheduleMotion();
      return;
    }
    motion.expandedMousePaw = mouseIdleTimer === undefined && !hasHeldMouseButton();
    motion.completingTap = true;
    noteHandKey(key, motion.expandedMousePaw);
    motions.delete(key);
    motions.set(key, motion);
    if (projectionEnabled && !fishingFrameVisible && !characterSwitch && entranceStartedAt === null) {
      if (frameBuffer && nativeFrameEnabled) {
        addCanvasKeyProjection(canvasProjections, key, character, workstation.devicesFacePet, workstation.keyboardLayout);
      } else {
        showKeyProjection(projectionLayer, key, character, workstation.devicesFacePet, workstation.keyboardLayout);
      }
    }
    updateInput(motion);
  }

  function release(source: string): void {
    const motion = inputs.get(source);
    if (!motion) return;
    inputs.delete(source);
    if (--motion.holds === 0) {
      noteHandKey(motion.key, motion.expandedMousePaw);
      updateInput(motion);
    }
  }

  function preserveBrowserShortcut(event: KeyboardEvent): boolean {
    return event.code === 'Tab' || event.code === 'Escape' || event.metaKey || event.ctrlKey || event.altKey;
  }

  function playRandomAction(): void {
    if (entranceStartedAt !== null || exitStartedAt !== null || characterSwitch) return;
    const now = performance.now();
    // 手动触发的动作按本次点击重新计时，避免被自动打瞌睡逻辑立刻打断。
    lastActivityAt = now;
    // 已有待机动作时直接切到新的随机动作，不播放退场过渡。
    if (activeIdle) beginIdleExit(now);
    idleExit = null;
    pendingSleep = false;
    startIdle(pickRandomIdle(character), now, true);
    scheduleIdleTick(now);
    scheduleMotion();
  }

  // 双击桌宠：动作播放中则停止当前动作；闲置时随机播放一个动作。
  // 双击不依赖落点，避免在角色外双击被误判为拖拽。
  canvas.addEventListener('dblclick', (event) => {
    if (event.button !== 0) return;
    pendingDragStart = null;
    if (dragStartedAt !== null) endPetDragging();
    if (interruptManualAction()) {
      // 正在播放主动触发的动作：双击仅停止，不再切到新动作。
      characterTaps = 0;
      return;
    }
    playRandomAction();
    characterTaps = 0;
  });

  window.addEventListener('keydown', (event) => {
    if (!inputEnabled || exitStartedAt !== null) return;
    // 主动触发的动作播放期间，键盘输入可以打断：立即收起当前动作，再照常处理按键。
    interruptManualAction();
    recordActivity();
    if (isManualInteractionActive()) return;
    if (event.target instanceof Element && header.contains(event.target)
      && (event.code === 'Space' || event.code === 'Enter' || event.code.startsWith('Arrow'))) return;
    const key = keyForCode(event.code, workstation.keyboardLayout);
    if (!key) return;
    if (!preserveBrowserShortcut(event)) event.preventDefault();
    if (!event.repeat) hold(`key:${event.code}`, key, true);
  });

  window.addEventListener('keyup', (event) => {
    if (!inputEnabled || exitStartedAt !== null) return;
    // 结束了锁定动作后，松键仍需正常释放，避免按键卡在按下状态。
    recordActivity();
    const source = `key:${event.code}`;
    if (!inputs.has(source)) return;
    if (!preserveBrowserShortcut(event)) event.preventDefault();
    release(source);
  });

  function resetPointer(): void {
    pointer = null;
    window.clearTimeout(mouseIdleTimer);
    mouseIdleTimer = undefined;
  }

  function refreshMouseIdleTimer(): void {
    window.clearTimeout(mouseIdleTimer);
    mouseIdleTimer = window.setTimeout(() => {
      mouseIdleTimer = undefined;
      scheduleMotion();
    }, mouseIdleDelayMs);
  }

  function setMouseButton(button: MouseButton, down: boolean): void {
    const motion = mouseButtons[button];
    if (down) {
      if (headRubGesture || cheekPinchGesture) return;
      noteMouseInput();
      clearTypingIdle();
      refreshMouseIdleTimer();
      if (!motion.held) {
        motion.held = true;
        motion.completingTap = true;
        // 鼠标点击波纹属于「按键投影」的一部分，开关关闭时不显示（鼠标本体视觉不受影响）。
        if (projectionEnabled && !fishingFrameVisible && !characterSwitch && entranceStartedAt === null && exitStartedAt === null) {
          addMouseClickEffect(mouseClickEffects, button, mouse, workstation.devicesFacePet, performance.now());
        }
        status.textContent = `${character}点击鼠标${mouseButtonLabels[button]}`;
      }
      scheduleMotion();
      return;
    }
    if (!motion.held) return;
    motion.held = false;
    refreshMouseIdleTimer();
    scheduleMotion();
  }

  function moveMouse(deltaX: number, deltaY: number): void {
    if (headRubGesture || cheekPinchGesture) return;
    noteMouseInput();
    clearTypingIdle();
    if (!keyForMousePaw(true)) {
      // 换算桌面上的相对位移，在键盘左侧给鼠标留一小块活动范围；键鼠反向时轨迹同步旋转 180°。
      const home = mouseHomeFor(workstation.keyboardLayout);
      const direction = workstation.devicesFacePet ? -1 : 1;
      const dx = direction * deltaX * scene.width / Math.max(1, canvas.clientWidth) * 0.18;
      const dy = direction * deltaY * scene.height / Math.max(1, canvas.clientHeight) * 0.18;
      mouse.x = Math.max(home.x - 10, Math.min(home.x + 10, mouse.x + dx));
      mouse.y = Math.max(home.y - 12, Math.min(home.y + 12, mouse.y + dy));
    }
    refreshMouseIdleTimer();
    scheduleMotion();
  }

  window.addEventListener('pointermove', (event) => {
    // 非角色区域按下后：移动超过阈值才启动拖拽（单击不拖窗口）。
    if (pendingDragStart && (event.buttons & 1) && movedPastTap(event, pendingDragStart)) {
      pendingDragStart = null;
      startPetDragging();
      return;
    }
    if (characterPress?.pointerId === event.pointerId) {
      if (!(event.buttons & 1)) cancelCharacterPress();
      else if (!movedPastTap(event, characterPress.start)) return;
      else if (characterPress.gesture) beginHeldGesture();
      else {
        cancelCharacterPress();
        startPetDragging();
        return;
      }
    }
    if (event.pointerType !== 'mouse' || !inputEnabled) return;
    // 先记录活动并唤醒：闲置自动动作（非手动）应被鼠标移动打断（wakeFromIdle 内部只跳过手动动作）。
    noteMouseInput();
    recordActivity();
    // 手动触发的动作播放期间忽略鼠标移动姿态，不打断动作。
    if (lockedIdle) return;
    if (isManualInteractionActive()) return;
    if (cheekPinchGesture?.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) {
        if (stopCheekPinch()) scheduleMotion();
        return;
      }
      if (!canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
      const point = scenePoint(event);
      const dx = point.x - cheekPinchGesture.start.x;
      const dy = point.y - cheekPinchGesture.start.y;
      const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
      cheekPinchGesture.offset = { x: dx / scale, y: dy / scale };
      scheduleMotion();
      return;
    }
    if (headRubGesture?.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) {
        if (stopHeadRub()) scheduleMotion();
        return;
      }
      if (!canvas.hasPointerCapture(event.pointerId)) canvas.setPointerCapture(event.pointerId);
      const point = scenePoint(event);
      const dx = point.x - headRubGesture.start.x;
      const dy = point.y - headRubGesture.start.y;
      // 保留鼠标移动方向，限制拖出头部后颈部的摆幅。
      const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
      headRubGesture.offset = { x: dx / scale, y: dy / scale };
      scheduleMotion();
      return;
    }
    if (pendingKeyTap?.pointerId === event.pointerId) {
      if ((event.buttons & 1) === 0) {
        finishKeyTap(false);
      } else if (movedPastTap(event, pendingKeyTap.start)) {
        finishKeyTap(false);
        startPetDragging();
      }
      return;
    }
    if (!petWindow && event.target === canvas) {
      const hovered = scenePoint(event);
      canvas.classList.toggle('head-rub-hover', isOnHead(hovered) || isOnCheek(hovered));
    }
    if (nativeMouse) return;
    const next = { x: event.clientX, y: event.clientY };
    if (pointer && next.x === pointer.x && next.y === pointer.y) return;
    moveMouse(pointer ? next.x - pointer.x : 0, pointer ? next.y - pointer.y : 0);
    pointer = next;
  });

  document.documentElement.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'mouse') return;
    recordActivity();
    if (nativeMouse || !pointer) return;
    resetPointer();
    scheduleMotion();
  });

  function scenePoint(event: MouseEvent): MousePosition {
    const box = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) * scene.width / box.width,
      y: (event.clientY - box.top) * scene.height / box.height,
    };
  }

  function hitTestHead(path: Path2D | undefined, point: MousePosition, transform = headHitArea?.transform): boolean {
    if (!transform || !path) return false;
    ctx.save();
    ctx.setTransform(transform);
    const hit = ctx.isPointInPath(path, point.x * canvas.width / scene.width, point.y * canvas.height / scene.height);
    ctx.restore();
    return hit;
  }

  function isOnCharacter(point: MousePosition): boolean {
    if (hitTestHead(headHitArea?.path, point)) return true;
    const body = headHitArea?.body;
    if (!body) return false;
    ctx.save();
    ctx.resetTransform();
    const occluded = ctx.isPointInPath(keyboardSilhouetteFor(workstation.keyboardLayout), point.x, point.y);
    ctx.restore();
    return body.paths.some((path, i) => (!occluded || i >= (body.behindKeyboard ?? 0))
      && hitTestHead(path, point, body.transform));
  }

  function isOnHead(point: MousePosition): boolean {
    if (!headHitArea || !hitTestHead(headHitArea.path, point)) return false;
    const local = headHitArea.transform.inverse().transformPoint(new DOMPoint(
      point.x * canvas.width / scene.width,
      point.y * canvas.height / scene.height,
    ));
    const dx = (local.x - 120) / 49;
    const dy = (local.y - 69) / 38;
    return dx * dx + dy * dy <= 1;
  }

  function isOnCheek(point: MousePosition): boolean {
    return hitTestHead(headHitArea?.cheek, point);
  }

  function stopHeadRub(): boolean {
    if (!headRubGesture) return false;
    const { pointerId } = headRubGesture;
    headRubGesture = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    canvas.classList.remove('head-rubbing');
    status.textContent = '';
    return true;
  }

  function stopCheekPinch(immediate = false): boolean {
    const hadGesture = cheekPinchGesture !== null;
    if (cheekPinchGesture) {
      const { pointerId } = cheekPinchGesture;
      cheekPinchGesture = null;
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      canvas.classList.remove('head-rubbing');
      if (status.textContent === `正在捏${character}的脸`) status.textContent = '';
    }
    if (immediate) {
      const wasActive = cheekPinch.amount > 0;
      cheekPinch.x = 0;
      cheekPinch.y = 0;
      cheekPinch.amount = 0;
      cheekPinch.returning = false;
      if (wasActive || hadGesture) updateSceneLabel();
      return wasActive || hadGesture;
    }
    if (hadGesture) {
      cheekPinch.returning = true;
      cheekPinch.returnElapsedMs = 0;
      cheekPinch.returnX = cheekPinch.x;
      cheekPinch.returnY = cheekPinch.y;
      updateSceneLabel();
    }
    return hadGesture;
  }

  function movedPastTap(event: MouseEvent, start: MousePosition): boolean {
    return Math.hypot(event.clientX - start.x, event.clientY - start.y) >= windowDragThreshold;
  }

  function finishKeyTap(tapped: boolean): void {
    if (!pendingKeyTap) return;
    const { pointerId, key } = pendingKeyTap;
    pendingKeyTap = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (tapped) {
      const source = `pointer:${pointerId}`;
      hold(source, key);
      release(source);
    }
  }

  if (!petWindow) canvas.addEventListener('pointerleave', () => canvas.classList.remove('head-rub-hover'));

  function cancelCharacterPress(): void {
    characterTaps = 0;
    const press = characterPress;
    characterPress = null;
    window.clearTimeout(holdTimer);
    if (press && canvas.hasPointerCapture(press.pointerId)) canvas.releasePointerCapture(press.pointerId);
  }

  function beginHeldGesture(): void {
    if (!characterPress?.gesture) return;
    const { pointerId, point: start, gesture } = characterPress;
    characterPress = null;
    characterTaps = 0;
    window.clearTimeout(holdTimer);
    const motion = { pointerId, start, offset: { x: 0, y: 0 } };
    // 捏脸 / 摸头开始时把爪子从鼠标上拿开，回到待机姿势，避免手还搭在鼠标上。
    resetPointer();
    resetMouseButtons();
    clearMouseClickEffects(80);
    if (gesture === 'cheek') {
      cheekPinchGesture = motion;
      cheekPinch.returning = false;
      status.textContent = `正在捏${character}的脸`;
      updateSceneLabel();
    } else {
      headRubGesture = motion;
      status.textContent = `正在揉${character}的头`;
    }
    canvas.classList.remove('head-rub-hover');
    canvas.classList.add('head-rubbing');
    scheduleMotion();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.ctrlKey && navigator.platform.startsWith('Mac')) || exitStartedAt !== null) return;
    // 休息提醒激活期间（揉脸 / 收起 / 伸懒腰全过程）：整只桌宠任意位置点击都命中，
    // 完全禁止拖拽。揉脸阶段的点击用于响应伸懒腰并重置计时；收起 / 伸懒腰阶段只吞掉点击。
    if (event.isPrimary && restReminder) {
      characterTaps = 0;
      if (restReminder.phase === 'rubbing') {
        dismissRestReminder(performance.now(), true);
        render();
      }
      return;
    }
    // 主动触发的动作播放期间：单击不打断、也不允许拖拽；双击由 dblclick 处理，键盘另行打断。
    if (lockedIdle) {
      characterTaps = 0;
      return;
    }
    if (!inputEnabled || isManualInteractionActive()) {
      // 退场动画等过渡期间同样延迟拖拽，避免双击被拖拽吞掉。
      if (event.isPrimary) pendingDragStart = { x: event.clientX, y: event.clientY };
      return;
    }
    const point = scenePoint(event);
    const key = fishingFrameVisible || characterSwitch || entranceStartedAt !== null
      ? undefined : keyAtPoint(point.x, point.y, workstation.devicesFacePet, workstation.keyboardLayout);
    if (event.isPrimary && isOnCharacter(point)) {
      const gesture = event.pointerType !== 'mouse' ? null : !activeIdle && !idleExit && isOnCheek(point)
        ? 'cheek' : isOnHead(point) ? 'head' : null;
      characterPress = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, point, gesture };
      canvas.setPointerCapture(event.pointerId);
      if (gesture) holdTimer = window.setTimeout(beginHeldGesture, 300);
      return;
    }
    characterTaps = 0;
    if (!key) {
      if (event.isPrimary && event.pointerType === 'mouse' && !activeIdle && !idleExit && isOnCheek(point)) {
        canvas.setPointerCapture(event.pointerId);
        cheekPinchGesture = { pointerId: event.pointerId, start: point, offset: { x: 0, y: 0 } };
        cheekPinch.returning = false;
        resetPointer();
        resetMouseButtons();
        clearMouseClickEffects(80);
        canvas.classList.remove('head-rub-hover');
        canvas.classList.add('head-rubbing');
        status.textContent = `正在捏${character}的脸`;
        updateSceneLabel();
        scheduleMotion();
      } else if (event.isPrimary && event.pointerType === 'mouse' && isOnHead(point)) {
        canvas.setPointerCapture(event.pointerId);
        headRubGesture = { pointerId: event.pointerId, start: point, offset: { x: 0, y: 0 } };
        resetPointer();
        resetMouseButtons();
        clearMouseClickEffects(80);
        canvas.classList.remove('head-rub-hover');
        canvas.classList.add('head-rubbing');
        status.textContent = `正在揉${character}的头`;
        scheduleMotion();
      } else if (event.isPrimary) {
        resetMouseButtons();
        clearMouseClickEffects(80);
        // 记录按下位置，等指针移动超过阈值再启动拖拽（见 pointermove）。
        // 单击空白不再立即拖窗口，从而不会吞掉双击；双击由 dblclick 处理。
        pendingDragStart = { x: event.clientX, y: event.clientY };
      }
      return;
    }
    clearMouseClickEffects(80);
    canvas.setPointerCapture(event.pointerId);
    if (petWindow && event.isPrimary && event.pointerType === 'mouse') {
      pendingKeyTap = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, key };
    } else {
      hold(`pointer:${event.pointerId}`, key);
    }
  });
  const endPointer = (event: PointerEvent) => {
    if (event.button === 0) pendingDragStart = null;
    if (characterPress?.pointerId === event.pointerId) {
      const taps = event.type === 'pointerup' && event.button === 0 && !movedPastTap(event, characterPress.start)
        && isOnCharacter(scenePoint(event)) ? characterTaps + 1 : 0;
      cancelCharacterPress();
      characterTaps = taps;
    }
    if (cheekPinchGesture?.pointerId === event.pointerId && stopCheekPinch()) scheduleMotion();
    if (headRubGesture?.pointerId === event.pointerId && stopHeadRub()) scheduleMotion();
    if (pendingKeyTap?.pointerId === event.pointerId) {
      finishKeyTap(event.type === 'pointerup' && event.button === 0 && !movedPastTap(event, pendingKeyTap.start));
    }
    release(`pointer:${event.pointerId}`);
    if (!nativeMouse && event.pointerType === 'mouse') {
      const button = mouseButtonFromDom(event.button);
      if (button) setMouseButton(button, false);
    }
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  window.addEventListener('pointerdown', (event) => {
    recordActivity();
    if (nativeMouse || event.pointerType !== 'mouse' || !inputEnabled || exitStartedAt !== null || isManualInteractionActive()) return;
    if (event.target instanceof Element && header.contains(event.target)) return;
    if (cheekPinchGesture || headRubGesture || pendingKeyTap || inputs.has(`pointer:${event.pointerId}`)) return;
    if (petWindow && event.button === 0 && event.target === canvas) return;
    const button = mouseButtonFromDom(event.button);
    if (!button) return;
    if (button === 'middle' && event.target === canvas) event.preventDefault();
    setMouseButton(button, true);
  });
  window.addEventListener('pointerup', recordActivity);
  window.addEventListener('wheel', () => {
    noteMouseInput();
    recordActivity();
  }, { passive: true });
  canvas.addEventListener('lostpointercapture', (event) => {
    endPointer(event);
  });
  window.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    if (characterPress) cancelCharacterPress();
    if (stopCheekPinch()) scheduleMotion();
    if (stopHeadRub()) scheduleMotion();
    if (pendingKeyTap) finishKeyTap(!movedPastTap(event, pendingKeyTap.start));
  });

  function clearInput(cancelGestures: boolean, resetNativeMouse: boolean): void {
    // 失焦或进入独占动作时清空输入来源，避免按键一直停在按下的状态。
    inputs.clear();
    motions.clear();
    lockedIdle = null;
    typingStartedAt = -Infinity;
    lastKeyPressAt = -Infinity;
    keyTimes.length = 0;
    clearSweat();
    clearTypingIdle();
    if (cancelGestures) {
      cancelCharacterPress();
      stopCheekPinch();
      stopHeadRub();
      finishKeyTap(false);
    }
    canvas.classList.remove('head-rub-hover');
    if (!nativeMouse || resetNativeMouse) {
      resetPointer();
      resetMouseButtons(true);
    }
  }

  function resetInput(cancelGestures = true, resetNativeMouse = false): void {
    clearInput(cancelGestures, resetNativeMouse);
    if (headRubGesture || cheekPinchGesture || cheekPinch.amount > 0) {
      scheduleMotion();
    } else {
      if (activeIdle === null) status.textContent = '';
      finishMotion();
    }
  }

  window.addEventListener('blur', () => resetInput());
  if (petWindow) {
    void petWindow.listen<boolean>('pet-input-enabled', ({ payload }) => {
      if (inputEnabled === payload) return;
      inputEnabled = payload;
      // 显示桌宠时取消正在播放的隐藏动画。
      if (payload && hideStartedAt !== null) {
        hideStartedAt = null;
        updateSceneLabel();
      }
      resetInput(true, true);
      clearKeyProjections();
      clearMouseClickEffects();
    });
    void petWindow.listen<PetPreferences>('pet-preferences', ({ payload }) => {
      setBaseOpacity(payload.opacity);
      applySweatSettings(payload);
      if (typeof payload.devicesFacePet === 'boolean'
        && workstation.devicesFacePet !== payload.devicesFacePet) {
        workstation.devicesFacePet = payload.devicesFacePet;
        const home = mouseHomeFor(workstation.keyboardLayout);
        mouse.x = 2 * home.x - mouse.x;
        mouse.y = 2 * home.y - mouse.y;
        finishKeyTap(false);
        clearKeyProjections();
        clearMouseClickEffects();
        if (left.target === 'mouse') left.from = null;
        else updateHand(left, null, 0);
        updateHand(right, null, 0);
        clearTypingIdle();
        scheduleMotion();
        // 立即重绘一次，确保方向切换当帧即反映到键盘/鼠标朝向。
        render();
      }
      if (isKeyboardLayout(payload.keyboardLayout)) {
        setKeyboardLayout(payload.keyboardLayout);
      }
      if (payload.gazePriority && payload.gazePriority !== gazePriority) {
        gazePriority = payload.gazePriority;
        refreshCursorPoll();
        scheduleMotion();
      }
      setProjectionEnabled(payload.keyProjection);
      if (payload.projectionHeight !== undefined && payload.projectionHeight !== projectionHeight) {
        applyProjectionHeight(payload.projectionHeight);
      }
      selectCharacter(payload.character);
      setRestPreferences(payload.restReminder);
    });
    void petWindow.listen('pet-random-action', () => playRandomAction());
    void petWindow.listen<PassThroughCursor | null>('pet-pass-through-cursor', ({ payload }) => {
      passThroughCursor = payload;
      syncPassThroughHover(true);
    });
    void petWindow.listen<boolean>('pet-visible', ({ payload }) => {
      if (windowVisible === payload) return;
      windowVisible = payload;
      syncVisibility();
    });
    void petWindow.listen<PetAction>('pet-input', ({ payload }) => {
      if (payload.kind === 'reset') nativeMouse = false;
      if (!inputEnabled || isHidden() || exitStartedAt !== null) return;
      // 动作播放期间：键盘输入可以打断（立即收起动作）。
      if (payload.kind === 'key' || payload.kind === 'backgroundKey') {
        interruptManualAction();
      }
      // 先记录活动并唤醒：闲置自动动作（非手动）应被鼠标打断；手动动作在 wakeFromIdle 内被跳过。
      if (payload.kind !== 'reset') recordActivity();
      // 手动触发的动作播放期间忽略鼠标姿态，不打断动作。
      if (lockedIdle) return;
      if (isManualInteractionActive()) return;
      if (payload.kind === 'mouse') {
        nativeMouse = true;
        moveMouse(payload.dx, payload.dy);
      } else if (payload.kind === 'mouseButton') {
        nativeMouse = true;
        setMouseButton(payload.button, payload.down);
      } else if (payload.kind === 'reset') {
        resetInput(true, true);
      } else if (payload.kind === 'key' || payload.kind === 'backgroundKey') {
        const source = `background:${payload.code}`;
        if (!payload.down) {
          // 松开前可能已经把焦点切回桌宠。
          release(source);
        } else if (payload.kind === 'backgroundKey' || !document.hasFocus()) {
          const key = keyForCode(payload.code, workstation.keyboardLayout);
          if (key) hold(source, key, true);
        }
      }
    });
    void petWindow.listen('pet-drag-ended', () => {
      endPetDragging();
    });
    // 系统移动循环期间 WebView 收不到 pointerup，这里只兜底未真正进入移动循环的情况。
    window.addEventListener('pointerup', (event) => {
      if (event.button === 0 && dragStartedAt !== null) endPetDragging();
    });
    void petWindow.listen('pet-show', () => {
      // 从隐藏状态重新显示时，重播一次出场动画。
      exitStartedAt = null;
      hideStartedAt = null;
      wakeFromIdle();
      stopCheekPinch(true);
      resetInput();
      projectionLayer.replaceChildren();
      entranceStartedAt = performance.now();
      updateSceneLabel();
      scheduleMotion();
    });
    void petWindow.listen('pet-hide', () => {
      if (hideStartedAt !== null || exitStartedAt !== null) return;
      endEntrance();
      wakeFromIdle();
      stopCheekPinch(true);
      resetInput();
      projectionLayer.replaceChildren();
      hideStartedAt = performance.now();
      updateSceneLabel();
      scheduleMotion();
    });
    void petWindow.listen<string>('pet-interact', ({ payload }) => {
      if (isShortIdle(payload)) triggerInteraction(payload);
    });
    void petWindow.listen('pet-exit', () => {
      if (exitStartedAt !== null) return;
      windowVisible = true;
      endEntrance();
      finishRestReminder(performance.now());
      wakeFromIdle(true);
      stopCheekPinch(true);
      resetInput(true, true);
      clearKeyProjections();
      clearMouseClickEffects();
      exitStartedAt = performance.now();
      clearRestTimer();
      syncPassThroughHover();
      updateSceneLabel();
      scheduleMotion();
    });
    window.addEventListener('focus', () => resetInput(false));
  }
  function syncVisibility(): void {
    if (isHidden()) {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      previousTime = 0;
      if (restReminder) {
        const now = performance.now();
        beginIdleExit(now);
        idleExit = null;
        finishRestReminder(now);
      }
      clearRestTimer();
      window.clearTimeout(idleTimer);
      idleTimer = undefined;
      idleTimerAt = Infinity;
      window.clearTimeout(nativeFrameTimer);
      nativeFrameTimer = undefined;
      nativeFrameDirty = false;
      window.clearInterval(cursorPollTimer);
      cursorPollTimer = undefined;
      endEntrance();
      stopCheekPinch(true);
      resetInput(true, true);
      clearKeyProjections();
      clearMouseClickEffects();
      releaseExitBuffer();
      return;
    }
    armRestTimer(restDueAt);
    render();
    updateIdleScene();
    if (characterSwitch || idleExit || pendingSleep || exitStartedAt !== null) scheduleMotion();
  }
  document.addEventListener('visibilitychange', syncVisibility);
  new ResizeObserver(resizeCanvas).observe(canvas);
  window.addEventListener('resize', resizeCanvas);
  redrawWhenExitLoads(render);
  restartRestTimer(performance.now());
  updateSceneLabel();
  resizeCanvas();
  if (entranceStartedAt !== null) scheduleMotion();
  updateIdleScene();
}
