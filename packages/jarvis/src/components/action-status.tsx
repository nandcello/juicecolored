"use client";

import { Check, CircleCheck, CircleX, Clock3, TriangleAlert, WifiOff, X } from "lucide-react";
import {
  isFailure,
  statusName,
  type ActionFeedback,
  type FeedbackStatus,
} from "../lib/action-feedback";
import c from "./action-status.module.css";

// Each status has its own silhouette, so pending and settled states never rely
// on color: clock (waiting), circled check (observed), plain check (accepted,
// not measurable), triangle (device disagreed), no-signal (contact lost),
// circled cross (request failed). None of them animate.
const ICONS: Record<FeedbackStatus, typeof Clock3> = {
  pending: Clock3,
  confirmed: CircleCheck,
  accepted: Check,
  mismatch: TriangleAlert,
  uncertain: WifiOff,
  failed: CircleX,
};

export function StatusMark({
  feedback,
  size = 16,
  decorative = false,
  name,
}: {
  feedback?: Pick<ActionFeedback, "label" | "status">;
  size?: number;
  decorative?: boolean;
  name?: string;
}) {
  if (!feedback) return null;
  const Icon = ICONS[feedback.status];
  const label = name ?? statusName(feedback);
  return (
    <span
      className={c.mark}
      data-status={feedback.status}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      title={label}
    >
      <Icon size={size} strokeWidth={2} aria-hidden="true" />
    </span>
  );
}

// A fixed-width slot keeps controls from shifting when a mark appears.
export function MarkSlot({ feedback }: { feedback?: ActionFeedback }) {
  return (
    <span className={c.slot}>
      <StatusMark feedback={feedback} />
    </span>
  );
}

export function ActionTray({
  items,
  onDismiss,
  onRetry,
}: {
  items: ActionFeedback[];
  onDismiss: (seq: number) => void;
  onRetry: (item: ActionFeedback) => void;
}) {
  return (
    <section className={c.tray} aria-label="Action status" hidden={!items.length}>
      <ul>
        {items.map((item) => {
          const failed = isFailure(item.status);
          return (
            <li key={item.seq} data-status={item.status} role={failed ? "alert" : undefined}>
              <StatusMark feedback={item} size={18} />
              <div className={c.text}>
                <span className={c.label}>{item.label}</span>
                {item.deviceName && !item.label.includes(item.deviceName) && (
                  <span className={c.target}>{item.deviceName}</span>
                )}
                {failed && item.message && <p className={c.message}>{item.message}</p>}
                {failed && item.retry && (
                  <button className={c.retry} onClick={() => onRetry(item)}>
                    {item.retry.kind === "metadata" ? "Edit again" : "Try again"}
                  </button>
                )}
              </div>
              {item.status !== "pending" && (
                <button
                  className={c.dismiss}
                  aria-label={`Dismiss ${item.label}`}
                  onClick={() => onDismiss(item.seq)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
