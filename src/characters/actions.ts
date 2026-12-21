import { isTimelineBehavior, timelineDurationMs } from './behavior';
import { sameCharacterRef } from './catalog';
import type {
  ActionRegistration, Behavior, CharacterRef, Handoff, MemberInfo, MenuActionSummary,
  PackRuntime, PointerGestureKind, Trigger,
} from './types';

export interface PointerActionBinding {
  readonly action: ActionRegistration;
  readonly area: string;
  readonly gesture: PointerGestureKind;
}

export interface IdleActionBinding {
  readonly action: ActionRegistration;
  readonly afterMs: number;
  readonly priority: number;
  readonly loop: boolean;
}

export interface RandomActionBinding {
  readonly action: ActionRegistration;
  readonly intervalMs: number;
  readonly chance: number;
  readonly weight: number;
  readonly cooldownMs: number;
}

export interface MenuActionBinding {
  readonly id: string;
  readonly label: string;
  readonly action: ActionRegistration;
}

export interface MemberActionIndex {
  readonly memberId: string;
  readonly actionsById: ReadonlyMap<string, ActionRegistration>;
  readonly pointer: readonly PointerActionBinding[];
  readonly pointerAreas: ReadonlySet<string>;
  readonly menu: readonly MenuActionBinding[];
  readonly idle: readonly IdleActionBinding[];
  readonly random: readonly RandomActionBinding[];
  readonly restReminderStart?: ActionRegistration;
  readonly restReminderAcknowledge?: ActionRegistration;
  readonly entrance?: ActionRegistration;
  readonly exit?: ActionRegistration;
  readonly handoffsByDirection: ReadonlyMap<string, Handoff>;
}

export interface TransitionPlan<T> {
  readonly animate: boolean;
  readonly durationMs: number;
  readonly lockInput: boolean;
  readonly registration?: T;
}

function directionKey(fromMemberId: string, toMemberId: string): string {
  return `${fromMemberId}->${toMemberId}`;
}

function behaviorDurationMs(behavior: Behavior): number {
  if (isTimelineBehavior(behavior)) return timelineDurationMs(behavior);
  return behavior.kind === 'builtin' ? behavior.durationMs ?? 0 : 0;
}

function indexMemberActions(
  member: MemberInfo,
  handoffs: readonly Handoff[] = [],
): MemberActionIndex {
  const actions = member.actions ?? [];
  const actionsById = new Map<string, ActionRegistration>();
  const pointer: PointerActionBinding[] = [];
  const pointerAreas = new Set<string>();
  const menu: MenuActionBinding[] = [];
  const idle: IdleActionBinding[] = [];
  const random: RandomActionBinding[] = [];
  let restReminderStart: ActionRegistration | undefined;
  let restReminderAcknowledge: ActionRegistration | undefined;
  let entrance: ActionRegistration | undefined;
  let exit: ActionRegistration | undefined;

  for (const action of actions) {
    actionsById.set(action.id, action);
    for (const trigger of action.triggers) {
      switch (trigger.type) {
        case 'pointer':
          pointer.push({ action, area: trigger.area, gesture: trigger.gesture });
          pointerAreas.add(trigger.area);
          break;
        case 'menu':
          menu.push({
            id: action.id,
            label: trigger.label ?? action.label ?? action.id,
            action,
          });
          break;
        case 'idle':
          idle.push({
            action,
            afterMs: Math.max(0, trigger.afterMs),
            priority: trigger.priority ?? 0,
            loop: trigger.loop ?? false,
          });
          break;
        case 'random':
          random.push({
            action,
            intervalMs: Math.max(1, trigger.intervalMs),
            chance: Math.max(0, Math.min(1, trigger.chance)),
            weight: Math.max(0, trigger.weight ?? 1),
            cooldownMs: Math.max(0, trigger.cooldownMs ?? 0),
          });
          break;
        case 'restReminder':
          if (trigger.phase === 'start' && !restReminderStart) restReminderStart = action;
          if (trigger.phase === 'acknowledge' && !restReminderAcknowledge) restReminderAcknowledge = action;
          break;
        case 'entrance':
          if (!entrance) entrance = action;
          break;
        case 'exit':
          if (!exit) exit = action;
          break;
      }
    }
  }

  // Lower threshold first; on equal thresholds higher priority wins.
  idle.sort((a, b) => (a.afterMs !== b.afterMs ? a.afterMs - b.afterMs : b.priority - a.priority));

  const handoffsByDirection = new Map<string, Handoff>();
  for (const handoff of handoffs) {
    const key = directionKey(handoff.from, handoff.to);
    if (!handoffsByDirection.has(key)) {
      handoffsByDirection.set(key, handoff);
    }
  }

  return {
    memberId: member.id,
    actionsById,
    pointer,
    pointerAreas,
    menu,
    idle,
    random,
    restReminderStart,
    restReminderAcknowledge,
    entrance,
    exit,
    handoffsByDirection,
  };
}

export function summarizeMemberCapabilities(member: MemberInfo): {
  readonly menuActions: readonly MenuActionSummary[];
  readonly supportedTriggers: readonly Trigger['type'][];
} {
  const index = indexMemberActions(member);
  const triggerSet = new Set<Trigger['type']>();
  for (const action of member.actions ?? []) {
    for (const trigger of action.triggers) {
      triggerSet.add(trigger.type);
    }
  }
  return {
    menuActions: index.menu.map(({ id, label }) => ({ id, label })),
    supportedTriggers: [...triggerSet],
  };
}

function pickByWeight(entries: readonly RandomActionBinding[], rng: () => number): RandomActionBinding | undefined {
  if (!entries.length) return undefined;
  const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let draw = rng() * totalWeight;
  for (const entry of entries) {
    draw -= entry.weight;
    if (draw < 0) return entry;
  }
  return entries[entries.length - 1];
}

function bindMember(runtime: PackRuntime, memberId: string) {
  const member = runtime.members.find((m) => m.id === memberId);
  if (!member) throw new Error(`Member "${memberId}" not found in pack "${runtime.id}"`);
  return {
    ref: { packId: runtime.id, memberId },
    index: indexMemberActions(member, runtime.handoffs),
  };
}

export class ActionRegistry {
  private current: ReturnType<typeof bindMember>;
  private revision = 1;
  private readonly cooldownUntil = new Map<string, number>();
  private readonly lastRandomAttemptAt = new Map<string, number>();

  constructor(runtime: PackRuntime, memberId: string) {
    this.current = bindMember(runtime, memberId);
  }

  get ref(): CharacterRef {
    return this.current.ref;
  }

  get version(): number {
    return this.revision;
  }

  get index(): MemberActionIndex {
    return this.current.index;
  }

  /**
   * Re-index for a new runtime/member, invalidating previous gestures, timers,
   * cooldowns, and late events carrying an older version or ref.
   */
  bind(runtime: PackRuntime, memberId: string): number {
    this.current = bindMember(runtime, memberId);
    this.cooldownUntil.clear();
    this.lastRandomAttemptAt.clear();
    this.revision++;
    return this.revision;
  }

  isEventCurrent(version: number, ref: CharacterRef): boolean {
    return version === this.revision && sameCharacterRef(ref, this.ref);
  }

  hasAction(actionId: string): boolean {
    return this.index.actionsById.has(actionId);
  }

  getAction(actionId: string): ActionRegistration | undefined {
    return this.index.actionsById.get(actionId);
  }

  // --- Pointer gestures ---
  hasAnyPointerGesture(): boolean {
    return this.index.pointer.length > 0;
  }

  hasPointerArea(area: string): boolean {
    return this.index.pointerAreas.has(area);
  }

  matchPointerGesture(area: string, gesture: PointerGestureKind): ActionRegistration | undefined {
    return this.index.pointer.find((entry) => entry.area === area && entry.gesture === gesture)?.action;
  }

  // --- Menu actions ---
  menuActions(): readonly MenuActionBinding[] {
    return this.index.menu;
  }

  findMenuAction(actionId: string): MenuActionBinding | undefined {
    return this.index.menu.find((entry) => entry.id === actionId);
  }

  // --- Idle actions (independent of random actions) ---
  hasIdleActions(): boolean {
    return this.index.idle.length > 0;
  }

  nextIdleDueAt(lastActivityAt: number, afterElapsedMs = 0): number {
    let earliest = Infinity;
    for (const entry of this.index.idle) {
      if (entry.afterMs >= afterElapsedMs) {
        const dueAt = lastActivityAt + entry.afterMs;
        if (dueAt < earliest) earliest = dueAt;
      }
    }
    return earliest;
  }

  pickIdleAction(
    idleElapsedMs: number,
    predicate?: (binding: IdleActionBinding) => boolean,
  ): IdleActionBinding | undefined {
    let best: IdleActionBinding | undefined;
    for (const entry of this.index.idle) {
      if (idleElapsedMs < entry.afterMs) continue;
      if (predicate && !predicate(entry)) continue;
      if (!best || entry.priority > best.priority || (entry.priority === best.priority && entry.afterMs > best.afterMs)) {
        best = entry;
      }
    }
    return best;
  }

  // --- Random actions (independent of idle actions) ---
  hasRandomActions(): boolean {
    return this.index.random.length > 0;
  }

  private randomDueAt(entry: RandomActionBinding, baselineMs: number): number {
    if (entry.weight <= 0 || entry.chance <= 0) return Infinity;
    const lastAttempt = this.lastRandomAttemptAt.get(entry.action.id) ?? baselineMs;
    const cooldownEnd = this.cooldownUntil.get(entry.action.id) ?? -Infinity;
    return Math.max(lastAttempt + entry.intervalMs, cooldownEnd);
  }

  nextRandomCheckAt(nowMs: number, baselineMs: number): number {
    let earliest = Infinity;
    for (const entry of this.index.random) {
      earliest = Math.min(earliest, this.randomDueAt(entry, baselineMs));
    }
    return Math.max(nowMs, earliest);
  }

  /**
   * Evaluate due random triggers: filter cooldowns & predicates first, roll chance
   * on eligible due entries, then select by weight if multiple pass.
   */
  tryPickRandomAction(
    nowMs: number,
    baselineMs: number,
    rng: () => number,
    predicate?: (binding: RandomActionBinding) => boolean,
  ): RandomActionBinding | undefined {
    if (!this.index.random.length) return undefined;
    const dueCandidates: RandomActionBinding[] = [];
    for (const entry of this.index.random) {
      if (nowMs < this.randomDueAt(entry, baselineMs)) continue;
      if (predicate && !predicate(entry)) continue;
      dueCandidates.push(entry);
    }
    if (!dueCandidates.length) return undefined;

    for (const entry of dueCandidates) {
      this.lastRandomAttemptAt.set(entry.action.id, nowMs);
    }

    const passed = dueCandidates.filter((entry) => rng() < entry.chance);
    const chosen = pickByWeight(passed, rng);
    if (chosen && chosen.cooldownMs > 0) {
      this.cooldownUntil.set(chosen.action.id, nowMs + chosen.cooldownMs);
    }
    return chosen;
  }

  /**
   * Weighted draw directly across all registered random actions (e.g. when a host
   * uses a unified chance roll like the builtin short-idle timer).
   */
  pickWeightedRandomAction(
    rng: () => number,
    predicate?: (binding: RandomActionBinding) => boolean,
  ): RandomActionBinding | undefined {
    const eligible = this.index.random.filter(
      (entry) => entry.weight > 0 && (!predicate || predicate(entry)),
    );
    return pickByWeight(eligible, rng);
  }

  // --- Rest reminder hooks ---
  restReminderStartAction(): ActionRegistration | undefined {
    return this.index.restReminderStart;
  }

  restReminderAcknowledgeAction(): ActionRegistration | undefined {
    return this.index.restReminderAcknowledge;
  }

  // --- Lifecycle & directional handoff plans (zero-registration => instant, no lock) ---
  planEntrance(): TransitionPlan<ActionRegistration> {
    const action = this.index.entrance;
    if (!action) return { animate: false, durationMs: 0, lockInput: false };
    return {
      animate: true,
      durationMs: behaviorDurationMs(action.behavior),
      lockInput: false,
      registration: action,
    };
  }

  planHandoff(fromMemberId: string, toMemberId: string): TransitionPlan<Handoff> {
    const handoff = this.index.handoffsByDirection.get(directionKey(fromMemberId, toMemberId));
    if (!handoff) return { animate: false, durationMs: 0, lockInput: false };
    return {
      animate: true,
      durationMs: Math.max(
        handoff.durationMs ?? 0,
        behaviorDurationMs(handoff.behavior),
        handoff.partnerBehavior ? timelineDurationMs(handoff.partnerBehavior) : 0,
      ),
      lockInput: false,
      registration: handoff,
    };
  }

  planExit(): TransitionPlan<ActionRegistration> {
    const action = this.index.exit;
    if (!action) return { animate: false, durationMs: 0, lockInput: false };
    return {
      animate: true,
      durationMs: behaviorDurationMs(action.behavior),
      lockInput: true,
      registration: action,
    };
  }
}
