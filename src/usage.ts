import type {
  LocationRef,
  SessionStatsInfo,
  TokenUsageInfo,
  UsageLimitsInfo,
  UsageLimitsMeter,
} from "@opencode/client";

export const METER_LABEL = {
  rolling: "5h",
  weekly: "Week",
  monthly: "Month",
} as const;

export type MeterName = keyof typeof METER_LABEL;

export const METER_NAMES = Object.keys(METER_LABEL) as MeterName[];

export const SHOW_TYPES = ["off", "sidebar", "footer", "both"] as const;

export type ShowType = (typeof SHOW_TYPES)[number];

export interface Settings {
  showTypes: ShowType;
  rolling: boolean;
  weekly: boolean;
  monthly: boolean;
  resets: boolean;
  tokens: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  showTypes: "both",
  rolling: true,
  weekly: true,
  monthly: true,
  resets: true,
  tokens: false,
};

export type SettingKey = keyof Settings;

export type ToggleKey = Exclude<SettingKey, "showTypes">;

export function cycleShowType(current: ShowType, step: 1 | -1 = 1): ShowType {
  const index = SHOW_TYPES.indexOf(current);
  const next = (index + step + SHOW_TYPES.length) % SHOW_TYPES.length;
  return SHOW_TYPES[next];
}

export function showsIn(
  showType: ShowType,
  place: "sidebar" | "footer",
): boolean {
  return showType === "both" || showType === place;
}

const WARNING_PERCENT = 70;
const DANGER_PERCENT = 90;

const REFRESH_INTERVAL_MS = 60_000;
const REFRESH_SOON_DELAY_MS = 3_000;
const RESET_GRACE_MS = 1_000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

const NARROW_NO_BREAK_SPACE = "\u202f";

export interface UsageState {
  limits: UsageLimitsInfo | null;
  month: SessionStatsInfo | null;
}

export function initialUsageState(): UsageState {
  return { limits: null, month: null };
}

export type Tone = "normal" | "warning" | "danger";

export function formatReset(at: number | undefined, now = Date.now()): string {
  if (!at || !Number.isFinite(at) || at <= now) return "";

  const date = new Date(at);
  const day = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  const time = date
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .replaceAll(NARROW_NO_BREAK_SPACE, " ");
  return `${day}, ${time}`;
}

function formatCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  if (value < 0.01) return "<$0.01";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function formatTokens(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (safe < 1000) return String(Math.round(safe));

  const units = ["K", "M", "B", "T"];
  let scaled = safe / 1000;
  let unitIndex = 0;
  while (scaled >= 1000 && unitIndex < units.length - 1) {
    scaled /= 1000;
    unitIndex++;
  }

  const digits = scaled < 100 ? 1 : 0;
  return `${scaled.toFixed(digits).replace(/\.0$/, "")}${units[unitIndex]}`;
}

export function totalTokens(tokens: TokenUsageInfo | undefined): number {
  if (!tokens) return 0;
  return (
    (tokens.input ?? 0) +
    (tokens.output ?? 0) +
    (tokens.reasoning ?? 0) +
    (tokens.cache?.read ?? 0) +
    (tokens.cache?.write ?? 0)
  );
}

export function meterValue(meter: UsageLimitsMeter | undefined): string {
  if (!meter) return "";
  return `${meter.limited ? 100 : Math.round(meter.percent)}%`;
}

export function meterTone(meter: UsageLimitsMeter | undefined): Tone {
  if (!meter) return "normal";
  if (meter.limited || meter.percent >= DANGER_PERCENT) return "danger";
  if (meter.percent >= WARNING_PERCENT) return "warning";
  return "normal";
}

export function sessionText(
  cost: number,
  tokens: TokenUsageInfo | undefined,
  showTokens: boolean,
): string {
  const parts: string[] = [];
  if (cost > 0) parts.push(formatCost(cost));
  if (showTokens) parts.push(`(${formatTokens(totalTokens(tokens))})`);
  return parts.join(" ");
}

interface UsageClient {
  experimental: {
    usage: {
      limits(input?: {
        location?: { directory?: string };
      }): Promise<{ data: UsageLimitsInfo | null }>;
    };
    session: {
      stats(input?: {
        from?: number;
        to?: number;
        tools?: "none";
      }): Promise<SessionStatsInfo>;
    };
  };
}

interface UsageOptions {
  readonly client: UsageClient;
  readonly location: LocationRef | undefined;
  readonly update: (mutation: (draft: UsageState) => void) => void;
}

function startOfMonth(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

function nextReset(limits: UsageLimitsInfo | null, now: number): number | null {
  const upcoming = METER_NAMES.map(
    (name) => limits?.go?.[name]?.resetsAt,
  ).filter((at): at is number => !!at && Number.isFinite(at) && at > now);
  return upcoming.length > 0 ? Math.min(...upcoming) : null;
}

function createTimeout() {
  let handle: ReturnType<typeof setTimeout> | undefined;

  const cancel = () => {
    clearTimeout(handle);
    handle = undefined;
  };

  return {
    cancel,
    schedule(callback: () => void, delayMs: number) {
      cancel();
      handle = setTimeout(callback, delayMs);
    },
  };
}

export function createUsage({ client, location, update }: UsageOptions) {
  const poll = {
    handle: undefined as ReturnType<typeof setInterval> | undefined,
  };
  const debounce = createTimeout();
  const resetTimer = createTimeout();
  let inflight: Promise<void> | undefined;
  let stopped = false;

  async function fetchLimits(): Promise<UsageLimitsInfo | null | undefined> {
    try {
      const directory = location?.directory;
      const result = await client.experimental.usage.limits(
        location ? { location: { directory } } : undefined,
      );
      return result.data;
    } catch {
      return undefined;
    }
  }

  async function fetchMonth(
    now: number,
  ): Promise<SessionStatsInfo | undefined> {
    try {
      return await client.experimental.session.stats({
        from: startOfMonth(now),
        to: now,
        tools: "none",
      });
    } catch {
      return undefined;
    }
  }

  function scheduleNextReset(limits: UsageLimitsInfo | null) {
    resetTimer.cancel();
    if (stopped) return;

    const now = Date.now();
    const at = nextReset(limits, now);
    if (at === null) return;

    const delay = Math.min(at - now + RESET_GRACE_MS, MAX_TIMEOUT_MS);
    resetTimer.schedule(() => void refresh(), delay);
  }

  async function load() {
    const now = Date.now();
    const [limits, month] = await Promise.all([fetchLimits(), fetchMonth(now)]);

    if (limits !== undefined) {
      update((draft) => {
        draft.limits = limits;
      });
      scheduleNextReset(limits);
    }
    if (month) {
      update((draft) => {
        draft.month = month;
      });
    }
  }

  function refresh(): Promise<void> {
    inflight ??= load().finally(() => {
      inflight = undefined;
    });
    return inflight;
  }

  function refreshSoon() {
    debounce.schedule(() => void refresh(), REFRESH_SOON_DELAY_MS);
  }

  function start() {
    stopped = false;
    clearInterval(poll.handle);
    poll.handle = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
  }

  function stop() {
    stopped = true;
    clearInterval(poll.handle);
    poll.handle = undefined;
    debounce.cancel();
    resetTimer.cancel();
  }

  return { refresh, refreshSoon, start, stop };
}
