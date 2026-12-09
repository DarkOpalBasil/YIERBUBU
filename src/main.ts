import './style.css';
import { keyboardSilhouette, keyAtPoint, keyForCode, keyPoint, keyPosition, type KeyPlacement } from './keyboard';
import { mouseGripPoint, mouseHome, type MousePosition } from './mouse';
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
import { drawExit, exitMs, redrawWhenExitLoads } from './exit';
import { drawStretchFrame, stretchFramesReady } from './stretch';
import { stretchChairMotion, stretchDurationMs } from './stretchMotion';
import { whistleDurationMs } from './whistle';
import { drawMakeupFrame } from './makeup';
import { makeupDurationMs, makeupNextFrameIn } from './makeupMotion';
import { nosePickDurationMs, nosePickNextFrameIn } from './nosePick';
import { drawCheekPinchFrame, type CheekPinchMotion } from './cheekPinch';
import { wipeDurationMs } from './wipeSweat';
import { showKeyProjection } from './keyProjection';
import { tauri, type PetPreferences, type PetSettings } from './desktopApi';

const contactProgress = 0.75;
const minTapProgress = 0.94;
const changeKeySeconds = 0.06;
const mouseIdleDelayMs = 350;
const keyReleaseForMouse = 0.38;
const headRubRadius = 78;
const windowDragThreshold = 4;
// 流汗/皱眉触发参数可在「更多设置」里调整，这里给出与旧版本一致的默认基准。
// 采用“打字频率”模型：统计最近 1 秒内按了几次键，达到阈值并持续“连续时长”后才冒汗。
const SWEAT_WINDOW_MS = 1000;   // 频率统计的滚动窗口（1 秒 → 计数即“每秒按键数”）
const SWEAT_BREAK_MS = 1000;    // 停顿超过此值判定为中断，重置频率与紧张计时
let sweatRatePerSec = 5;         // 每秒按键数阈值：≥ 此值算“快速打字”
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

type PetAction =
  | { kind: 'key' | 'backgroundKey'; code: string; down: boolean }
  | { kind: 'mouse'; dx: number; dy: number }
  | { kind: 'activity' }
  | { kind: 'reset' };

const petWindow = tauri?.window.getCurrentWindow();
if (petWindow) document.documentElement.classList.add('desktop-pet');

interface KeyMotion {
  key: KeyPlacement;
  holds: number;
  progress: number;
  completingTap: boolean;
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

const shortIdleActions = {
  tea: { durationMs: teaDurationMs, weight: 2 },
  boba: { durationMs: bobaDurationMs, weight: 2 },
  stretch: { durationMs: stretchDurationMs, weight: 2, ready: stretchFramesReady },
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

function isShortIdle(kind: IdleKind): kind is ShortIdleKind {
  return Object.hasOwn(shortIdleActions, kind);
}

function pickShortIdle(character: Character): ShortIdleKind {
  const available = shortIdleKinds.filter(kind => {
    const action = shortIdleActions[kind];
    return !('ready' in action) || action.ready(character);
  });
  let draw = Math.random() * available.reduce((total, kind) => total + shortIdleActions[kind].weight, 0);
  for (const kind of available) {
    draw -= shortIdleActions[kind].weight;
    if (draw < 0) return kind;
  }
  return available[available.length - 1];
}

// 右键「随机动作」：在当前角色可播放的动作里加权随机（补妆仅一二、抠鼻屎仅布布）。
function pickRandomIdle(character: Character): IdleKind {
  const available: { kind: IdleKind; weight: number }[] = [
    { kind: 'fishing', weight: 1 },
    { kind: 'phone', weight: 1 },
  ];
  for (const kind of shortIdleKinds) {
    const action = shortIdleActions[kind];
    if ('ready' in action && !action.ready(character)) continue;
    available.push({ kind, weight: action.weight });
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
  | { kind: 'desk'; at: number; from: DeskIdlePose };

const idleDescriptions: Record<IdleKind, string> = {
  fishing: '正在摸鱼',
  phone: '正在偷偷玩手机',
  tea: '正在喝热茶',
  boba: '正在喝珍珠奶茶',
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

function keyTarget(motion: KeyMotion | null, devicesFacePet: boolean): HandTarget | null {
  if (!motion) return null;
  const depth = pressDepthAt(motion.progress);
  return {
    id: motion.key,
    pose: { aim: keyPoint(motion.key, depth, devicesFacePet), swing: Math.min(1, motion.progress / contactProgress), pressDepth: depth },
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
  const projectionLayer = document.querySelector<HTMLDivElement>('#key-projections')!;
  let inputEnabled = true;
  let projectionEnabled = projectionControl.checked;
  const depths = new Map<KeyPlacement, number>();
  const mouse = { ...mouseHome };
  const workstation = { pressDepths: depths, mouse, devicesFacePet: false };
  let character = syncCharacter();

  function setSceneOpacity(percentage: number): void {
    const opacity = String(percentage / 100);
    if (stage.style.opacity !== opacity) stage.style.opacity = opacity;
  }

  if (tauri) {
    const { core } = tauri;
    try {
      const settings = await core.invoke<PetSettings>('get_pet_settings');
      inputEnabled = settings.inputEnabled;
      character = settings.preferences.character;
      projectionEnabled = settings.preferences.keyProjection;
      workstation.devicesFacePet = settings.preferences.devicesFacePet;
      setSceneOpacity(settings.preferences.opacity);
      applySweatSettings(settings.preferences);
    } catch (error) {
      console.error('读取桌宠设置失败', error);
    }
    canvas.tabIndex = 0;
    installHoverTip(canvas);
    canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      void core.invoke('open_pet_menu', { x: event.clientX, y: event.clientY }).catch((error: unknown) => {
        console.error('打开桌宠菜单失败', error);
        status.textContent = '打开桌宠菜单失败';
      });
    });
  } else {
    projectionControl.addEventListener('change', () => setProjectionEnabled(projectionControl.checked));
    characters.addEventListener('change', () => selectCharacter(syncCharacter()));
  }

  let selectedCharacter = character;
  let characterSwitch: { to: Character; startedAt: number } | null = null;
  let gazeKey: KeyPlacement | undefined;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let entranceStartedAt: number | null = reducedMotion.matches || document.hidden ? null : performance.now();
  let exitStartedAt: number | null = null;
  let hideStartedAt: number | null = null;
  const inputs = new Map<string, KeyMotion>();
  const motions = new Map<KeyPlacement, KeyMotion>();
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
  let frameId: number | null = null;
  let previousTime = 0;
  // 打字频率：保留最近按键时间戳（滚动窗口内计数即“每秒按键数”）。
  const keyTimes: number[] = [];
  let typingStartedAt = -Infinity;   // 当前这段“快速打字”的起始时刻
  let lastKeyPressAt = -Infinity;
  let sweat: { startedAt: number; lastPressAt: number } | null = null;
  let sweatIdleTimer: number | undefined;
  let lastActivityAt = performance.now();
  let activeIdle: { kind: IdleKind; startedAt: number } | null = null;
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

  function setProjectionEnabled(enabled: boolean): void {
    projectionEnabled = enabled;
    if (!enabled) projectionLayer.replaceChildren();
  }

  function fishingMotionAt(now: number): FishingMotion | null {
    if (reducedMotion.matches) {
      if (idleExit?.kind === 'fishing') idleExit = null;
      return activeIdle?.kind === 'fishing' ? { elapsedMs: fishingEnterMs, amount: 1 } : null;
    }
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
    if (reducedMotion.matches) {
      if (idleExit?.kind === 'desk') idleExit = null;
      return activeIdle && activeIdle.kind !== 'fishing'
        ? deskIdlePoseAt(activeIdle.kind, deskIdleEnterMs[activeIdle.kind], true, character)
        : null;
    }
    if (activeIdle && activeIdle.kind !== 'fishing') {
      return deskIdlePoseAt(activeIdle.kind, now - activeIdle.startedAt, false, character);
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

  function startIdle(kind: IdleKind, now: number, locked = false): void {
    activeIdle = { kind, startedAt: now };
    // 短动作的 durationMs 已含入场时间，长动作再补上入场，避免多播。
    const durationMs = isShortIdle(kind)
      ? idleDurationMs(kind)
      : idleDurationMs(kind) + idleEnterDuration(kind);
    lockedIdle = locked ? { startedAt: now, durationMs } : null;
    pendingSleep = false;
    projectionLayer.replaceChildren();
    updateSceneLabel();
    status.textContent = `${character}${idleDescriptions[kind]}`;
  }

  function endLockedIdle(now: number): void {
    if (!lockedIdle) return;
    beginIdleExit(now);
    scheduleIdleTick(now);
    scheduleMotion();
  }

  function beginIdleExit(now: number, queueSleep = false): void {
    if (!activeIdle) return;
    lockedIdle = null;
    const elapsedMs = now - activeIdle.startedAt;
    if (isShortIdle(activeIdle.kind)) lastShortIdleEndedAt = now;
    if (reducedMotion.matches) {
      idleExit = null;
    } else if (activeIdle.kind === 'fishing') {
      idleExit = { kind: 'fishing', at: now, elapsedMs };
    } else {
      const from = deskIdlePoseAt(activeIdle.kind, elapsedMs, false, character);
      idleExit = from ? { kind: 'desk', at: now, from } : null;
    }
    const previousText = `${character}${idleDescriptions[activeIdle.kind]}`;
    activeIdle = null;
    pendingSleep = queueSleep;
    if (status.textContent === previousText) status.textContent = '';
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
    if (document.hidden || entranceStartedAt !== null || exitStartedAt !== null || hideStartedAt !== null) return;

    if (!activeIdle) {
      if (pendingSleep || idleExit) return;
      armIdleTimer(now, nextIdleWaitMs(now));
      return;
    }

    // 手动触发的随机动作按固定时长播放，到点自动结束；期间不插播其他待机。
    if (lockedIdle) {
      const remaining = lockedIdle.startedAt + lockedIdle.durationMs - now;
      if (remaining <= 0) {
        endLockedIdle(now);
        return;
      }
      if (reducedMotion.matches) {
        armIdleTimer(now, remaining);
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
        if (reducedMotion.matches) scheduleIdleTick(now);
        return;
      }
      if (reducedMotion.matches) {
        armIdleTimer(now, remaining);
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

    if (reducedMotion.matches) {
      if (Number.isFinite(deepSleepRemaining)) armIdleTimer(now, deepSleepRemaining);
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
    const now = performance.now();
    ctx.setTransform(canvas.width / scene.width, 0, 0, canvas.height / scene.height, 0, 0);
    ctx.clearRect(0, 0, scene.width, scene.height);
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
    const wipeActive = !!sweat && sweatWipeEnabled && !reducedMotion.matches && sinceLastPress >= sweatHoldMs;
    const fadeProgress = sweat
      ? (reducedMotion.matches ? 1
        : Math.min(1, Math.max(0, (sinceLastPress - sweatHoldMs) / sweatFadeMs)))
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
      elapsedMs: reducedMotion.matches ? 750 : now - sweat.startedAt,
      opacity: sweatOpacity,
      browAlpha: browIntensity,
      wipe: wipeActive ? wipeProgress : undefined,
    };
    const fishing = fishingMotionAt(now);
    let deskIdle = currentDeskIdleAt(now);
    if (!fishing && !deskIdle && !activeIdle && pendingSleep && !characterSwitch && !document.hidden) {
      startIdle('sleep', now);
      deskIdle = currentDeskIdleAt(now);
      scheduleIdleTick(now);
    }
    const amount = isFishingVisible(fishing) ? fishing.amount : 0;
    const facing = gazeKey ? keyPosition(gazeKey, workstation.devicesFacePet).facing : 'left';
    if (characterSwitch) {
      headHitArea = null;
      fishingFrameVisible = false;
      drawCharacterSwitch(ctx, now - characterSwitch.startedAt, character, characterSwitch.to, facing, workstation);
      return;
    }
    if (cheekPinch.amount > 0) {
      fishingFrameVisible = false;
      headHitArea = drawCheekPinchFrame(ctx, workstation, character, cheekPinch, reducedMotion.matches);
      return;
    }
    fishingFrameVisible = amount >= fishingHandoff;
    if (deskIdle?.kind === 'makeup') {
      headHitArea = drawMakeupFrame(ctx, workstation, deskIdle.pose);
      return;
    }
    if (deskIdle?.kind === 'stretch') {
      const { artwork, chairMs } = deskIdle.pose;
      const chair = stretchChairMotion(chairMs);
      headHitArea = artwork
        ? drawStretchFrame(ctx, workstation, character, artwork, chair)
        : drawBearScene(ctx, left.pose, right.pose, workstation, character, facing, headRub, sweatMotion, chair);
      return;
    }
    if (!fishing || amount === 0) {
      headHitArea = drawBearScene(ctx, left.pose, right.pose, workstation, character, facing, headRub, sweatMotion,
        undefined, 1, deskIdle);
      return;
    }

    if (fishingFrameVisible) {
      const entryTime = fishingEntryFrame * fishingFrameMs;
      const elapsed = reducedMotion.matches ? 0
        : entryTime + fishingEntryOffsetMs + Math.max(0, fishing.elapsedMs - fishingCycleStartMs);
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
      headRub, sweatMotion, fishingChairMotion(amount));
  }

  function syncCharacter(): Character {
    return characters.querySelector<HTMLInputElement>('input:checked')?.value === '布布' ? '布布' : '一二';
  }

  function updateSceneLabel(): void {
    const label = exitStartedAt !== null ? `${character}正在蹬桌下班`
      : hideStartedAt !== null ? `${character}正在躲回键盘后`
        : entranceStartedAt !== null ? `${character}正在从键盘后粗现`
          : characterSwitch ? `${character}正在交接给${characterSwitch.to}`
            : cheekPinchGesture ? `${character}正在被捏脸`
              : activeIdle === null ? `${character}坐在键盘和鼠标前` : `${character}${idleDescriptions[activeIdle.kind]}`;
    canvas.setAttribute('aria-label', label);
  }

  // 出场动画只在这里结束：播完、切换角色、窗口隐藏或开启「减少动态效果」时。
  function endEntrance(now = performance.now()): void {
    if (entranceStartedAt === null) return;
    entranceStartedAt = null;
    lastActivityAt = now;
    updateSceneLabel();
  }

  function updateCharacterSwitch(now: number): void {
    if (!characterSwitch && selectedCharacter === character) return;

    const animateSwitch = !reducedMotion.matches && switchSpritesReady();
    if (!animateSwitch) {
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
    if (document.hidden || entranceStartedAt !== null || exitStartedAt !== null || hideStartedAt !== null) return;

    const now = performance.now();
    if (activeIdle === null) {
      if (pendingSleep || idleExit) {
        scheduleMotion();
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

  function recordActivity(): void {
    if (inputEnabled && !lockedIdle) wakeFromIdle();
  }

  function wakeFromIdle(): void {
    const now = performance.now();
    lastActivityAt = now;
    pendingSleep = false;
    if (activeIdle !== null) {
      beginIdleExit(now);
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
    wakeFromIdle();
    if (stopHeadRub()) scheduleMotion();
    if (stopCheekPinch(true)) scheduleMotion();
    finishKeyTap(false);
    canvas.classList.remove('head-rub-hover');
    selectedCharacter = next;
    projectionLayer.replaceChildren();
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
    render();
  }

  function keyForMousePaw(mouseActive: boolean): KeyMotion | null {
    let target: KeyMotion | null = null;
    // 右爪在画面左侧。交给鼠标后，按键剩余的回弹不再抢回这只爪。
    for (const motion of motions.values()) {
      if (keyPosition(motion.key, workstation.devicesFacePet).hand !== 'left') continue;
      const finishingRelease = !mouseActive && left.target === motion.key;
      if (motion.holds > 0 || motion.completingTap || motion.progress > keyReleaseForMouse || finishingRelease) {
        target = motion;
      }
    }
    return target;
  }

  function updateScene(seconds: number, immediate = false): boolean {
    const { devicesFacePet } = workstation;
    const mouseActive = mouseIdleTimer !== undefined;
    let leftTarget = keyTarget(keyForMousePaw(mouseActive), devicesFacePet);
    let rightTarget: KeyMotion | null = null;
    let activeKey: KeyPlacement | undefined;
    depths.clear();
    for (const [key, motion] of motions) {
      // 顺序按最近一次按下更新。每只爪优先照顾自己这侧最后按的键。
      if (keyPosition(key, devicesFacePet).hand === 'right') rightTarget = motion;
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
        leftTarget = { id: 'mouse', pose: { aim: mouseGripPoint(mouse), swing, pressDepth: 0, mouseGrip: 1 } };
      }
    }
    const leftMoving = updateHand(left, leftTarget, seconds);
    const rightMoving = updateHand(right, keyTarget(rightTarget, devicesFacePet), seconds);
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
    return leftMoving || rightMoving || mouseMoving || headMoving || pinchMoving;
  }

  function animate(time: number): void {
    frameId = null;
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

    const handsMoving = updateScene(seconds);
    const idleEntering = !document.hidden && activeIdle !== null
      && time - activeIdle.startedAt < idleEnterDuration(activeIdle.kind);
    if (keysMoving || handsMoving || sweat || idleExit || idleEntering || pendingSleep || characterSwitch || entranceStartedAt !== null || hideStartedAt !== null || (exitStartedAt !== null && performance.now() - exitStartedAt < exitMs)) {
      frameId = requestAnimationFrame(animate);
    }
    else {
      previousTime = 0;
      if (!activeIdle && !idleExit && !pendingSleep) scheduleIdleTick(performance.now());
    }
  }

  function finishMotion(): void {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    previousTime = 0;
    if (reducedMotion.matches) endEntrance();
    for (const [key, motion] of motions) {
      motion.completingTap = false;
      motion.progress = motion.holds > 0 ? 1 : 0;
      if (motion.progress === 0) motions.delete(key);
    }
    updateScene(changeKeySeconds, true);
    if (!reducedMotion.matches && (sweat || idleExit || pendingSleep || characterSwitch || entranceStartedAt !== null || exitStartedAt !== null)) scheduleMotion();
  }

  function scheduleMotion(): void {
    if (reducedMotion.matches) finishMotion();
    else if (frameId === null) frameId = requestAnimationFrame(animate);
  }

  function updateInput(motion: KeyMotion): void {
    status.textContent = `${character}${motion.holds > 0 ? '按下' : '松开'} ${motion.key.label} 键`;
    scheduleMotion();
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
    const motion = motions.get(key) ?? { key, holds: 0, progress: 0, completingTap: false };
    inputs.set(source, motion);
    if (motion.holds++ > 0) {
      if (fromKeyboard) scheduleMotion();
      return;
    }
    motion.completingTap = true;
    motions.delete(key);
    motions.set(key, motion);
    if (projectionEnabled && !fishingFrameVisible && !characterSwitch && entranceStartedAt === null) {
      showKeyProjection(projectionLayer, key, character, workstation.devicesFacePet);
    }
    updateInput(motion);
  }

  function release(source: string): void {
    const motion = inputs.get(source);
    if (!motion) return;
    inputs.delete(source);
    if (--motion.holds === 0) updateInput(motion);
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

  // 双击桌宠播放随机动作。
  canvas.addEventListener('dblclick', (event) => {
    if (event.button === 0 && characterTaps >= 2 && isOnCharacter(scenePoint(event))) playRandomAction();
    characterTaps = 0;
  });

  window.addEventListener('keydown', (event) => {
    if (!inputEnabled || lockedIdle || exitStartedAt !== null) return;
    recordActivity();
    if (event.target instanceof Element && header.contains(event.target)
      && (event.code === 'Space' || event.code === 'Enter' || event.code.startsWith('Arrow'))) return;
    const key = keyForCode(event.code);
    if (!key) return;
    if (!preserveBrowserShortcut(event)) event.preventDefault();
    if (!event.repeat) hold(`key:${event.code}`, key, true);
  });

  window.addEventListener('keyup', (event) => {
    if (!inputEnabled || lockedIdle || exitStartedAt !== null) return;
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

  function moveMouse(deltaX: number, deltaY: number): void {
    if (headRubGesture || cheekPinchGesture) return;
    if (!keyForMousePaw(true)) {
      // 换算桌面上的相对位移，在键盘左侧给鼠标留一小块活动范围。
      const dx = deltaX * scene.width / Math.max(1, canvas.clientWidth) * 0.18;
      const dy = deltaY * scene.height / Math.max(1, canvas.clientHeight) * 0.18;
      mouse.x = Math.max(mouseHome.x - 10, Math.min(mouseHome.x + 10, mouse.x + dx));
      mouse.y = Math.max(mouseHome.y - 12, Math.min(mouseHome.y + 12, mouse.y + dy));
    }
    window.clearTimeout(mouseIdleTimer);
    mouseIdleTimer = window.setTimeout(() => {
      mouseIdleTimer = undefined;
      scheduleMotion();
    }, mouseIdleDelayMs);
    scheduleMotion();
  }

  window.addEventListener('pointermove', (event) => {
    if (characterPress?.pointerId === event.pointerId) {
      if (!(event.buttons & 1)) cancelCharacterPress();
      else if (!movedPastTap(event, characterPress.start)) return;
      else if (characterPress.gesture) beginHeldGesture();
      else {
        cancelCharacterPress();
        void petWindow?.startDragging();
        return;
      }
    }
    if (event.pointerType !== 'mouse' || !inputEnabled) return;
    // 随机动作播放期间忽略鼠标移动，不打断动作。
    if (lockedIdle) return;
    recordActivity();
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
        void petWindow?.startDragging();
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
    const occluded = ctx.isPointInPath(keyboardSilhouette, point.x, point.y);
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
    if (gesture === 'cheek') {
      cheekPinchGesture = motion;
      cheekPinch.returning = false;
      status.textContent = `正在捏${character}的脸`;
      updateSceneLabel();
    } else {
      headRubGesture = motion;
      status.textContent = `正在揉${character}的头`;
    }
    resetPointer();
    canvas.classList.remove('head-rub-hover');
    canvas.classList.add('head-rubbing');
    scheduleMotion();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.ctrlKey && navigator.platform.startsWith('Mac')) || exitStartedAt !== null) return;
    // 随机动作播放期间点击桌宠，立即停止动作，不触发其他交互。
    if (lockedIdle) {
      characterTaps = 0;
      endLockedIdle(performance.now());
      return;
    }
    if (!inputEnabled) {
      if (event.isPrimary) void petWindow?.startDragging();
      return;
    }
    const point = scenePoint(event);
    const key = fishingFrameVisible || characterSwitch || entranceStartedAt !== null
      ? undefined : keyAtPoint(point.x, point.y, workstation.devicesFacePet);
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
      if (petWindow && event.isPrimary) void petWindow.startDragging();
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    if (petWindow && event.isPrimary && event.pointerType === 'mouse') {
      pendingKeyTap = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, key };
    } else {
      hold(`pointer:${event.pointerId}`, key);
    }
  });
  const endPointer = (event: PointerEvent) => {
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
  };
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);
  window.addEventListener('pointerdown', recordActivity);
  window.addEventListener('pointerup', recordActivity);
  window.addEventListener('wheel', recordActivity, { passive: true });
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

  function resetInput(cancelGestures = true): void {
    // 失焦清空所有输入来源，防止系统把 keyup 送给其他窗口时留下压住的键。
    inputs.clear();
    motions.clear();
    lockedIdle = null;
    typingStartedAt = -Infinity;
    lastKeyPressAt = -Infinity;
    keyTimes.length = 0;
    clearSweat();
    if (cancelGestures) {
      cancelCharacterPress();
      stopCheekPinch();
      stopHeadRub();
      finishKeyTap(false);
    }
    canvas.classList.remove('head-rub-hover');
    resetPointer();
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
      resetInput();
      projectionLayer.replaceChildren();
    });
    void petWindow.listen<PetPreferences>('pet-preferences', ({ payload }) => {
      setSceneOpacity(payload.opacity);
      applySweatSettings(payload);
      if (workstation.devicesFacePet !== payload.devicesFacePet) {
        workstation.devicesFacePet = payload.devicesFacePet;
        finishKeyTap(false);
        projectionLayer.replaceChildren();
        if (left.target === 'mouse') left.from = null;
        else updateHand(left, null, 0);
        updateHand(right, null, 0);
        scheduleMotion();
      }
      setProjectionEnabled(payload.keyProjection);
      selectCharacter(payload.character);
    });
    void petWindow.listen('pet-random-action', () => playRandomAction());
    void petWindow.listen<PetAction>('pet-input', ({ payload }) => {
      if (payload.kind === 'reset') nativeMouse = false;
      if (!inputEnabled || lockedIdle || document.hidden || exitStartedAt !== null) return;
      if (payload.kind !== 'reset') recordActivity();
      if (payload.kind === 'mouse') {
        nativeMouse = true;
        moveMouse(payload.dx, payload.dy);
      } else if (payload.kind === 'reset') {
        resetInput();
      } else if (payload.kind === 'key' || payload.kind === 'backgroundKey') {
        const source = `background:${payload.code}`;
        if (!payload.down) {
          // 松开前可能已经把焦点切回桌宠。
          release(source);
        } else if (payload.kind === 'backgroundKey' || !document.hasFocus()) {
          const key = keyForCode(payload.code);
          if (key) hold(source, key, true);
        }
      }
    });
    void petWindow.listen('pet-show', () => {
      // 从隐藏状态重新显示时，重播一次出场动画。
      exitStartedAt = null;
      hideStartedAt = null;
      wakeFromIdle();
      stopCheekPinch(true);
      resetInput();
      projectionLayer.replaceChildren();
      entranceStartedAt = reducedMotion.matches ? null : performance.now();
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
      // 减少动态效果时不播倒放，直接隐藏窗口。
      if (reducedMotion.matches) {
        void tauri?.core.invoke('hide_pet_window').catch((error: unknown) => {
          console.error('隐藏桌宠失败', error);
        });
        return;
      }
      hideStartedAt = performance.now();
      updateSceneLabel();
      scheduleMotion();
    });
    void petWindow.listen('pet-exit', () => {
      if (exitStartedAt !== null) return;
      endEntrance();
      wakeFromIdle();
      stopCheekPinch(true);
      resetInput();
      projectionLayer.replaceChildren();
      exitStartedAt = performance.now();
      updateSceneLabel();
      scheduleMotion();
    });
    window.addEventListener('focus', () => resetInput(false));
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      endEntrance();
      stopCheekPinch(true);
      resetInput();
      projectionLayer.replaceChildren();
    }
    updateIdleScene();
  });
  reducedMotion.addEventListener('change', () => {
    projectionLayer.replaceChildren();
    finishMotion();
    if (activeIdle !== null || pendingSleep) updateIdleScene();
  });
  new ResizeObserver(resizeCanvas).observe(canvas);
  window.addEventListener('resize', resizeCanvas);
  redrawWhenExitLoads(render);
  updateSceneLabel();
  resizeCanvas();
  if (entranceStartedAt !== null) scheduleMotion();
  updateIdleScene();
}
