import type { Device } from "./domain";

// Every action moves from "pending" to one settled status. Only "confirmed"
// means Jarvis observed the requested result; "accepted" is the most it can
// verify for writes without a readable target (direction nudges, defaults,
// background movement that has started).
export type FeedbackStatus =
  | "pending"
  | "confirmed"
  | "accepted"
  | "mismatch"
  | "uncertain"
  | "failed";

export type Retry =
  | { kind: "metadata"; id: string; name: string; room: string }
  | { kind: "saveScene"; id: string; name: string };

// Where the action's own control lives. Feedback for a surface that is not on
// screen (a closed dialog, a hidden card, another view) moves to the tray.
export type Surface = "card" | "settings" | "dialog" | "scenes" | "none";

export type ActionFeedback = {
  seq: number;
  key: string;
  label: string;
  surface: Surface;
  deviceId?: string;
  deviceName?: string;
  ref?: string;
  status: FeedbackStatus;
  message?: string;
  retry?: Retry;
};

export const SETTLED_OK: FeedbackStatus[] = ["confirmed", "accepted"];

export function isFailure(status: FeedbackStatus) {
  return status === "mismatch" || status === "uncertain" || status === "failed";
}

// Accessible wording for each status. Visible UI shows only the symbol for
// successful states; these words reach screen readers and tooltips.
export const STATUS_WORDS: Record<FeedbackStatus, string> = {
  pending: "waiting for confirmation",
  confirmed: "confirmed",
  accepted: "accepted, result cannot be measured",
  mismatch: "device reported a different state",
  uncertain: "not confirmed",
  failed: "failed",
};

export function statusName(feedback: Pick<ActionFeedback, "label" | "status">) {
  return `${feedback.label}: ${STATUS_WORDS[feedback.status]}`;
}

// Controls that change the same reported property share one feedback key so
// a later choice replaces the earlier mark instead of stacking beside it.
const GROUPS: Record<string, string> = {
  cancelTimer: "timer",
  stopFlow: "flow",
  temperature: "appearance",
  color: "appearance",
  scene: "appearance",
};

export function controlKey(id: string, action: string) {
  return `${id}:${GROUPS[action] ?? action}`;
}

const onOff = (value: unknown) => (value ? "on" : "off");

export function controlLabel(device: Device, action: string, data: Record<string, unknown>) {
  switch (action) {
    case "power":
      return `${device.kind === "fan" ? "Fan" : "Light"} power ${onOff(data.on)}`;
    case "speed":
      return `Fan speed ${Number(data.speed)}%`;
    case "fanMode":
      return `Airflow ${data.mode === "natural" ? "Natural" : "Steady"}`;
    case "oscillation":
      return `Oscillate ${onOff(data.on)}`;
    case "angle":
      return `Oscillation angle ${Number(data.angle)}°`;
    case "direction":
      return `Turn ${data.direction === "left" ? "left" : "right"}`;
    case "timer":
      return `Off timer ${Number(data.minutes)} minutes`;
    case "cancelTimer":
      return "Cancel off timer";
    case "indicator":
      return `Indicator light ${onOff(data.on)}`;
    case "sound":
      return `Button sounds ${onOff(data.on)}`;
    case "childLock":
      return `Child lock ${onOff(data.on)}`;
    case "brightness":
      return `Brightness ${Number(data.brightness)}%`;
    case "temperature":
      return `White light ${Number(data.kelvin)}K`;
    case "color":
      return `Color ${(typeof data.color === "string" ? data.color : "").toLowerCase()}`;
    case "scene":
      return "Scene";
    case "flow":
      return "Start effect";
    case "stopFlow":
      return "Stop effect";
    case "default":
      return "Save power-on default";
    default:
      return action;
  }
}
