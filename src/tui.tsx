import type { JSX } from "@opentui/solid";
import { For, Show, createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import {
  DEFAULT_SETTINGS,
  METER_LABEL,
  METER_NAMES,
  createUsage,
  cycleShowType,
  formatReset,
  formatTokens,
  initialUsageState,
  meterTone,
  meterValue,
  sessionText,
  showsIn,
  totalTokens,
  type MeterName,
  type SettingKey,
  type ShowType,
  type ToggleKey,
} from "./usage.ts";

type UsageLineProps = { prefix?: boolean; sessionID?: string };

const SETTINGS_ITEMS: ReadonlyArray<{
  key: SettingKey;
  label: string;
  description: string;
}> = [
  {
    key: "showTypes",
    label: "Show types",
    description: "Choose where usage is shown",
  },
  {
    key: "rolling",
    label: "5-hour allowance",
    description: "Show 5h percentage",
  },
  {
    key: "weekly",
    label: "Weekly allowance",
    description: "Show Week percentage",
  },
  {
    key: "monthly",
    label: "Monthly allowance",
    description: "Show Month percentage",
  },
  {
    key: "resets",
    label: "Reset times",
    description: "Show reset date and time in sidebar",
  },
  { key: "tokens", label: "Token totals", description: "Show token totals" },
];

export default Plugin.define({
  id: "usage-status",
  setup(context) {
    const { theme } = context;
    const muted = { fg: theme.text.muted };
    const primary = { fg: theme.text.base };
    const toneColor = {
      danger: theme.text.feedback.error.base,
      warning: theme.text.feedback.warning.base,
      normal: theme.text.base,
    };

    const [settings, updateSettings] = context.storage.store("settings", {
      initial: { ...DEFAULT_SETTINGS },
    });
    const [state, update] = context.storage.memory("usage", {
      initial: initialUsageState(),
    });
    const [tick, bumpTick] = createSignal(0);
    const usage = createUsage({
      client: context.client,
      location: context.location,
      update,
    });

    const isOn = (key: ToggleKey) => settings[key] ?? DEFAULT_SETTINGS[key];
    const showType = (): ShowType =>
      settings.showTypes ?? DEFAULT_SETTINGS.showTypes;
    const showsInPlace = (place: "sidebar" | "footer") =>
      showsIn(showType(), place);
    const meter = (name: MeterName) => state.limits?.go?.[name];
    const visibleMeters = () =>
      METER_NAMES.filter((name) => isOn(name) && !!meter(name));

    const sessionFigure = (sessionID: string | undefined) => {
      tick();
      if (!sessionID) return "";
      return sessionText(
        context.data.session.cost(sessionID),
        context.data.session.get(sessionID)?.tokens,
        isOn("tokens"),
      );
    };

    const hasUsage = (sessionID?: string) =>
      visibleMeters().length > 0 || !!sessionFigure(sessionID);

    const separator = () => <span style={muted}> · </span>;

    const sessionParts = (text: string): JSX.Element[] => [
      <span style={muted}>Session </span>,
      <span style={primary}>{text}</span>,
    ];

    const meterParts = (name: MeterName, showReset = false): JSX.Element[] => {
      const value = meter(name);
      const parts: JSX.Element[] = [
        <span style={muted}>{METER_LABEL[name]} </span>,
        <span style={{ fg: toneColor[meterTone(value)] }}>
          {meterValue(value)}
        </span>,
      ];

      if (name === "monthly" && isOn("tokens") && state.month) {
        parts.push(
          <span style={muted}>
            {" "}
            ({formatTokens(totalTokens(state.month.tokens))})
          </span>,
        );
      }

      if (showReset && isOn("resets")) {
        const reset = formatReset(value?.resetsAt);
        if (reset) parts.push(<span style={muted}> · resets {reset}</span>);
      }
      return parts;
    };

    const footerParts = ({
      prefix,
      sessionID,
    }: UsageLineProps): JSX.Element[] => {
      const segments = visibleMeters().map((name) => meterParts(name));

      const text = sessionFigure(sessionID);
      if (text) segments.push(sessionParts(text));

      const line = segments.flatMap((segment, index) =>
        index === 0 ? segment : [separator(), ...segment],
      );
      const showPrefix = prefix && visibleMeters().length > 0;
      return showPrefix ? [<span style={muted}>Usage: </span>, ...line] : line;
    };

    const UsageLine = (props: UsageLineProps) => (
      <Show when={showsInPlace("footer") && hasUsage(props.sessionID)}>
        <box flexShrink={0}>
          <text>{footerParts(props)}</text>
        </box>
      </Show>
    );

    const UsageSidebar = (props: { sessionID?: string }) => (
      <Show when={showsInPlace("sidebar") && hasUsage(props.sessionID)}>
        <box>
          <text>
            <b>Usage</b>
          </text>
          <For each={visibleMeters()}>
            {(name) => <text>{meterParts(name, true)}</text>}
          </For>
          <Show when={sessionFigure(props.sessionID)}>
            {(text) => <text>{sessionParts(text())}</text>}
          </Show>
        </box>
      </Show>
    );

    async function changeSetting(key: SettingKey, step: 1 | -1 = 1) {
      await updateSettings((draft) => {
        if (key === "showTypes") {
          draft.showTypes = cycleShowType(
            draft.showTypes ?? DEFAULT_SETTINGS.showTypes,
            step,
          );
          return;
        }
        draft[key] = !(draft[key] ?? DEFAULT_SETTINGS[key]);
      });
    }

    const settingValue = (key: SettingKey): string =>
      key === "showTypes" ? showType() : isOn(key) ? "on" : "off";

    const changeActions = (
      [
        ["left", -1],
        ["right", 1],
      ] as const
    ).map(([bind, step]) => ({
      bind,
      title: "change",
      selection: "required" as const,
      onTrigger: (key: SettingKey) => void changeSetting(key, step),
    }));

    const settingsOptions = () =>
      SETTINGS_ITEMS.map((item) => ({
        title: item.label,
        value: item.key,
        description: item.description,
        footer: settingValue(item.key),
      }));

    async function openSettings() {
      for (;;) {
        const picked = await context.ui.dialog.select<SettingKey>({
          title: "Usage settings",
          get options() {
            return settingsOptions();
          },
          actions: changeActions,
        });
        if (!picked) return;
        await changeSetting(picked);
      }
    }

    const refreshNow = () => void usage.refresh();

    const disposers = [
      context.ui.slot({
        append: "home.footer.status",
        render: () => <UsageLine prefix />,
      }),
      context.ui.slot({
        append: "prompt.footer.status",
        render: (input) => <UsageLine prefix sessionID={input.sessionID} />,
      }),
      context.ui.slot({
        append: "sidebar.content",
        render: (input) => <UsageSidebar sessionID={input.sessionID} />,
      }),
      context.data.on("session.usage.updated", () => {
        bumpTick((n) => n + 1);
        usage.refreshSoon();
      }),
      context.data.on("session.idle", usage.refreshSoon),
      context.data.on("credential.updated", refreshNow),
      context.data.on("credential.switched", refreshNow),
    ];

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "usage-status.settings",
          title: "Usage status: settings",
          description: "Choose which usage figures the footer and sidebar show",
          group: "Usage",
          palette: true,
          slash: { name: "usage-settings" },
          run: openSettings,
        },
      ],
    }));

    usage.start();
    refreshNow();

    return () => {
      usage.stop();
      for (const dispose of disposers) dispose();
    };
  },
});
