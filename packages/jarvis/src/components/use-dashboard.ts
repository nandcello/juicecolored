"use client";

import { useEffect, useRef, useState } from "react";
import type { Device, LightDevice, Scene, Snapshot } from "../lib/domain";
import { request } from "../lib/client";
import {
  controlKey,
  controlLabel,
  isFailure,
  STATUS_WORDS,
  type ActionFeedback,
  type FeedbackStatus,
  type Retry,
  type Surface,
} from "../lib/action-feedback";
import { expectedCommandState, matchesCommandState } from "../../command-state";

export type View = "devices" | "scenes" | "activity" | "settings";
export type Dialog = "connect" | "save" | "device" | "disconnect" | "help" | null;
type QR = { key: string; image: string; expires: number };
type Result = Record<string, unknown> & { warning?: string };
// `ref` re-points feedback at the server's record, such as a newly saved scene.
type Outcome = { status: FeedbackStatus; message?: string; ref?: string } | null;
type Spec = {
  operation: Record<string, unknown>;
  key: string;
  label: string;
  surface: Surface;
  deviceId?: string;
  ref?: string;
  // Applied to the displayed snapshot from the tap until the server answers.
  overlay?: (snapshot: Snapshot) => Snapshot;
  // Compares the server's snapshot with the request. Null clears the feedback.
  verify?: (next: Snapshot, result: Result) => Outcome;
  retry?: Retry;
};

// Confirmation marks stay long enough to be noticed, then the control returns
// to its resting state. Failures stay until dismissed or replaced.
const CONFIRMATION_MS = 5000;
const MOVEMENT_OPERATIONS = ["fanStop", "fanCheckEnd", "fanObserveEnd"];
const LOST_CONTACT =
  "Jarvis lost contact before it could check the result. Showing the last known state.";

function patchDevice(snapshot: Snapshot, id: string, change: (device: Device) => Device) {
  return { ...snapshot, devices: snapshot.devices.map((d) => (d.id === id ? change(d) : d)) };
}

export function useDashboard(initial: Snapshot) {
  const [state, setState] = useState(initial);
  const [selected, setSelected] = useState(initial.devices[0]?.id ?? "");
  const [view, setView] = useState<View>("devices");
  const [room, setRoom] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [draft, setDraft] = useState<Retry | null>(null);
  const [qr, setQR] = useState<QR | null>(null);
  const [region, setRegion] = useState(initial.region);
  const [stale, setStale] = useState(false);
  const [unverified, setUnverified] = useState<Set<string>>(() => new Set());
  const [checking, setChecking] = useState<string | null>(null);
  const [overlays, setOverlays] = useState<{ seq: number; apply: Spec["overlay"] }[]>([]);
  const [feedback, setFeedback] = useState<ActionFeedback[]>([]);
  const [announcement, setAnnouncement] = useState("");
  const lastAttempt = useRef(new Map<string, number>());
  // Jarvis's backend accepts one request per account at a time, so every
  // request runs through this client queue. Taps never wait for it: their
  // feedback and predicted state appear immediately, and unrelated controls
  // stay usable while earlier requests finish.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inflight = useRef(0);
  const sequence = useRef(0);
  const alive = useRef(true);
  const operationVersion = useRef(0);
  const backgroundMoving = state.devices.some((d) => d.kind === "fan" && !!d.direction?.motion);
  const qrVersion = useRef(0);
  const display = overlays.reduce((snapshot, o) => (o.apply ? o.apply(snapshot) : snapshot), state);
  const pendingDevices = new Set(
    feedback.filter((f) => f.status === "pending" && f.deviceId).map((f) => f.deviceId),
  );
  const shownDevices = display.devices
    .filter((d) => !d.hidden)
    .map((d) =>
      unverified.has(d.id)
        ? {
            ...d,
            online: false,
            error: d.error ?? "Unable to confirm the current state. Check again.",
          }
        : d,
    );
  const lights = shownDevices.filter((d): d is LightDevice => d.kind === "light");
  const selectable = view === "scenes" ? lights : shownDevices;
  const device = selectable.find((d) => d.id === selected) ?? selectable[0];
  const rooms = [...new Set(shownDevices.map((d) => d.room))];
  const activeRoom = room !== null && rooms.includes(room) ? room : null;
  const visible = shownDevices.filter((d) => activeRoom === null || d.room === activeRoom);
  const working = feedback.some((f) => f.status === "pending") || checking !== null;
  const refreshIds = JSON.stringify(
    (view === "devices" ? visible : device ? [device] : [])
      .filter((d) => !state.requiresReconnect || d.transport === "local")
      .map((d) => d.id),
  );

  function markUnverified(id: string, failed: boolean) {
    setUnverified((previous) => {
      const next = new Set(previous);
      if (failed) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function enqueue<T>(job: () => Promise<T>) {
    inflight.current++;
    operationVersion.current++;
    const result = queue.current.then(job).finally(() => {
      inflight.current--;
    });
    queue.current = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  useEffect(() => {
    alive.current = true;
    let polling = false;
    let cancelled = false;
    async function poll() {
      if (inflight.current || document.hidden || polling) return;
      polling = true;
      const version = operationVersion.current;
      try {
        const next = await request<Snapshot>();
        if (
          !cancelled &&
          alive.current &&
          !inflight.current &&
          operationVersion.current === version
        ) {
          setState(next);
          setStale(false);
        }
      } catch {
        if (!cancelled && alive.current) setStale(true);
      } finally {
        polling = false;
      }
    }
    const timer = setInterval(poll, backgroundMoving ? 1500 : 15000);
    document.addEventListener("visibilitychange", poll);
    void poll();
    return () => {
      cancelled = true;
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [backgroundMoving]);

  useEffect(() => {
    let cancelled = false;
    const ids: string[] = JSON.parse(refreshIds);
    async function refreshDevices() {
      if (cancelled || inflight.current || document.hidden || backgroundMoving) return;
      // Read every visible device on entry, then at most once per 30 seconds.
      // Background reads yield to any action the owner has queued.
      for (const id of ids) {
        if (cancelled || inflight.current || document.hidden) return;
        if (Date.now() - (lastAttempt.current.get(id) ?? 0) < 30000) continue;
        lastAttempt.current.set(id, Date.now());
        await enqueue(async () => {
          setChecking(id);
          let failed = false;
          try {
            await request({ type: "refresh", id });
          } catch {
            failed = true;
          }
          // Failed reads also change the recorded availability. Fetch that result
          // instead of leaving a previously-online card on screen.
          try {
            const next = await request<Snapshot>();
            if (alive.current) {
              markUnverified(id, failed);
              setState(next);
              setStale(failed);
            }
          } catch {
            if (alive.current) {
              markUnverified(id, true);
              setStale(true);
            }
          } finally {
            lastAttempt.current.set(id, Date.now());
            if (alive.current) setChecking(null);
          }
        });
      }
    }
    function resume() {
      if (document.hidden) return;
      // Coalesce visibility/focus events while still checking after app resume.
      for (const id of ids) {
        if (Date.now() - (lastAttempt.current.get(id) ?? 0) > 5000) lastAttempt.current.delete(id);
      }
      void refreshDevices();
    }
    // Defer startup so Strict Mode's discarded effect cannot issue a read.
    const startup = setTimeout(refreshDevices, 0);
    const timer = setInterval(refreshDevices, 5000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      cancelled = true;
      clearTimeout(startup);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [refreshIds, backgroundMoving]);

  function settle(seq: number, label: string, outcome: Outcome) {
    if (outcome)
      setAnnouncement(
        `${label}: ${STATUS_WORDS[outcome.status]}${outcome.message ? `. ${outcome.message}` : ""}`,
      );
    setFeedback((list) => {
      if (!outcome) return list.filter((f) => f.seq !== seq);
      return list.map((f) =>
        f.seq === seq
          ? {
              ...f,
              status: outcome.status,
              message: outcome.message,
              ref: outcome.ref ?? f.ref,
              retry: isFailure(outcome.status) ? f.retry : undefined,
            }
          : f,
      );
    });
    if (outcome && !isFailure(outcome.status))
      setTimeout(() => {
        if (alive.current) setFeedback((list) => list.filter((f) => f.seq !== seq));
      }, CONFIRMATION_MS);
  }

  function dismiss(seq: number) {
    setFeedback((list) => list.filter((f) => f.seq !== seq));
  }

  // Shows the action's effect and pending mark now; the request itself waits
  // its turn. Resolves with the server result, or undefined on failure.
  function run(spec: Spec): Promise<Result | undefined> {
    const type = String(spec.operation.type);
    if (backgroundMoving && !MOVEMENT_OPERATIONS.includes(type)) {
      setNotice({
        text: "The fan is moving. Stop it or wait for the movement to finish, then try again.",
        error: false,
      });
      return Promise.resolve(undefined);
    }
    const seq = ++sequence.current;
    const target = display.devices.find((d) => d.id === spec.deviceId);
    const tracksDevice = !!spec.deviceId && (type === "control" || type === "refresh");
    setNotice(null);
    setFeedback((list) => [
      ...list.filter((f) => f.key !== spec.key),
      {
        seq,
        key: spec.key,
        label: spec.label,
        surface: spec.surface,
        deviceId: spec.deviceId,
        deviceName: target?.name,
        ref: spec.ref,
        status: "pending",
        retry: spec.retry,
      },
    ]);
    setAnnouncement(`${spec.label}: ${STATUS_WORDS.pending}`);
    if (spec.overlay) setOverlays((list) => [...list, { seq, apply: spec.overlay }]);
    if (spec.deviceId) lastAttempt.current.set(spec.deviceId, Date.now());
    return enqueue(async () => {
      let outcome: Outcome = { status: "failed" };
      let result: Result | undefined;
      try {
        result = await request<Result>(spec.operation);
        if (type === "logout") {
          outcome = { status: "confirmed" };
          return result;
        }
        let next: Snapshot | undefined;
        try {
          next = await request<Snapshot>();
        } catch {
          /* Reported as lost contact below; the write is never repeated. */
        }
        if (!alive.current) return result;
        if (next) {
          setState(next);
          setStale(false);
          if (tracksDevice) markUnverified(spec.deviceId!, false);
          outcome = spec.verify ? spec.verify(next, result) : { status: "confirmed" };
        } else {
          setStale(true);
          if (tracksDevice) markUnverified(spec.deviceId!, true);
          outcome = { status: "uncertain", message: LOST_CONTACT };
        }
        return result;
      } catch (error) {
        result = undefined;
        const message =
          error instanceof Error ? error.message : "Jarvis could not complete the request.";
        if (alive.current && tracksDevice) markUnverified(spec.deviceId!, true);
        // A failed response can still have changed the device or its availability.
        // Recover the recorded state without ever repeating the operation.
        try {
          const next = await request<Snapshot>();
          if (alive.current) setState(next);
        } catch {
          if (alive.current) setStale(true);
        }
        outcome = { status: tracksDevice ? "uncertain" : "failed", message };
        return undefined;
      } finally {
        if (spec.deviceId) lastAttempt.current.set(spec.deviceId, Date.now());
        if (alive.current) {
          setOverlays((list) => list.filter((o) => o.seq !== seq));
          settle(seq, spec.label, outcome);
        }
      }
    });
  }

  function command(
    id: string,
    action: string,
    data: Record<string, unknown> = {},
    options: { label?: string; ref?: string } = {},
  ) {
    const target = display.devices.find((d) => d.id === id);
    if (!target) return Promise.resolve();
    const expected = expectedCommandState(target.kind, action, data);
    const predicts = Object.keys(expected).length > 0;
    return run({
      operation: { type: "control", id, action, data },
      key: controlKey(id, action),
      label: options.label ?? controlLabel(target, action, data),
      surface: "card",
      deviceId: id,
      ref: options.ref,
      overlay: predicts
        ? (snapshot) =>
            patchDevice(
              snapshot,
              id,
              (d) => ({ ...d, state: { ...d.state, ...expected } }) as Device,
            )
        : undefined,
      verify: (next, result) => {
        const observed = next.devices.find((d) => d.id === id);
        if (result.warning) return { status: "mismatch", message: result.warning };
        if (!observed?.online)
          return {
            status: "uncertain",
            message: `${target.name} did not report its state. Showing the last known state.`,
          };
        if (!predicts) return { status: "accepted" };
        return matchesCommandState(observed.state, expected)
          ? { status: "confirmed" }
          : {
              status: "mismatch",
              message: "The requested change was not confirmed. Showing the last reported state.",
            };
      },
    }).then(() => undefined);
  }

  function refresh(id: string) {
    const target = display.devices.find((d) => d.id === id);
    if (!target) return;
    const before = state.devices.find((d) => d.id === id)?.updatedAt ?? 0;
    void run({
      operation: { type: "refresh", id },
      key: `${id}:refresh`,
      label: `Check ${target.name}`,
      surface: "card",
      deviceId: id,
      verify: (next) => {
        const observed = next.devices.find((d) => d.id === id);
        return observed?.online && observed.updatedAt > before
          ? { status: "confirmed" }
          : {
              status: "uncertain",
              message: `${target.name} did not respond. Showing the last known state.`,
            };
      },
    });
  }

  function discover() {
    void run({
      operation: { type: "discover" },
      key: "discover",
      label: "Find devices",
      surface: "settings",
    });
  }

  // Background movement can only be verified as started or stopped; the
  // direction itself remains an estimate.
  async function fanTask(operation: Record<string, unknown>, label: string) {
    const id = String(operation.id);
    const result = await run({
      operation,
      key: `${id}:motion`,
      label,
      surface: "card",
      deviceId: id,
      verify: (_next, value) =>
        value.warning ? { status: "mismatch", message: value.warning } : { status: "accepted" },
    });
    return result?.ok === true;
  }

  function openDevice(id: string, nextDialog: "device" | "save") {
    setSelected(id);
    setDraft(null);
    setDialog(nextDialog);
  }
  function closeDialog() {
    qrVersion.current++;
    setQR(null);
    setDraft(null);
    setDialog(null);
  }
  function openConnect() {
    setQR(null);
    setRegion(state.region);
    setDialog("connect");
  }
  function retry(entry: ActionFeedback) {
    if (!entry.retry) return;
    setSelected(entry.retry.id);
    setDraft(entry.retry);
    setDialog(entry.retry.kind === "metadata" ? "device" : "save");
    dismiss(entry.seq);
  }

  async function startLogin() {
    const version = ++qrVersion.current;
    setQR(null);
    const result = await run({
      operation: { type: "startLogin", region },
      key: "login",
      label: "Create sign-in code",
      surface: "dialog",
      verify: () => null,
    });
    if (result && version === qrVersion.current) setQR(result as unknown as QR);
  }
  async function pollLogin() {
    if (!qr) return;
    const result = await run({
      operation: { type: "pollLogin", key: qr.key },
      key: "login",
      label: "Connect Xiaomi Home",
      surface: "dialog",
      verify: (next, value) =>
        value.connected && next.connected
          ? value.warning
            ? { status: "mismatch", message: value.warning }
            : { status: "confirmed" }
          : null,
    });
    if (result?.connected) {
      qrVersion.current++;
      setQR(null);
      setDialog(null);
    } else if (result?.pending)
      setNotice({
        text: "Waiting for approval. Scan the code in Xiaomi Home, then check again.",
        error: false,
      });
  }
  function disconnect() {
    closeDialog();
    void run({
      operation: { type: "disconnect" },
      key: "account",
      label: "Disconnect Xiaomi Home",
      surface: "settings",
      overlay: (snapshot) => ({ ...snapshot, connected: false, requiresReconnect: false }),
      verify: (next) =>
        next.connected
          ? { status: "mismatch", message: "Xiaomi Home is still connected. Try again." }
          : { status: "confirmed" },
    });
  }

  function saveMetadata(id: string, name: string, roomName: string) {
    setRoom(null);
    closeDialog();
    void run({
      operation: { type: "metadata", id, name, room: roomName },
      key: `${id}:metadata`,
      label: `Rename to ${name} · ${roomName}`,
      surface: "none",
      deviceId: id,
      retry: { kind: "metadata", id, name, room: roomName },
      overlay: (snapshot) => patchDevice(snapshot, id, (d) => ({ ...d, name, room: roomName })),
      verify: (next) => {
        const observed = next.devices.find((d) => d.id === id);
        return observed?.name === name && observed.room === roomName
          ? { status: "confirmed" }
          : { status: "mismatch", message: "Jarvis kept the previous name and room." };
      },
    });
  }
  function setHidden(id: string, hidden: boolean) {
    const target = display.devices.find((d) => d.id === id);
    if (hidden) {
      setRoom(null);
      closeDialog();
    }
    void run({
      operation: { type: "visibility", id, hidden },
      key: `${id}:visibility`,
      label: `${hidden ? "Hide" : "Restore"} ${target?.name ?? "device"}`,
      surface: "none",
      deviceId: id,
      overlay: (snapshot) => patchDevice(snapshot, id, (d) => ({ ...d, hidden })),
      verify: (next) =>
        !!next.devices.find((d) => d.id === id)?.hidden === hidden
          ? { status: "confirmed" }
          : { status: "mismatch", message: "The device visibility did not change." },
    });
  }
  function saveScene(id: string, name: string) {
    const target = display.devices.find((d): d is LightDevice => d.id === id && d.kind === "light");
    closeDialog();
    const placeholder = `pending-scene-${sequence.current + 1}`;
    void run({
      operation: { type: "saveScene", id, name },
      key: placeholder,
      label: `Save scene ${name}`,
      surface: "scenes",
      ref: placeholder,
      retry: { kind: "saveScene", id, name },
      overlay: target
        ? (snapshot) => ({
            ...snapshot,
            scenes: [
              ...snapshot.scenes,
              {
                id: placeholder,
                name,
                description: "Saved light",
                mode: target.state.mode,
                kelvin: target.state.kelvin,
                color: target.state.color,
                brightness: target.state.brightness,
              },
            ],
          })
        : undefined,
      verify: (next) => {
        const saved = next.scenes.findLast((scene) => scene.name === name);
        return saved
          ? { status: "confirmed", ref: saved.id }
          : { status: "mismatch", message: "The scene was not saved." };
      },
    });
  }
  function deleteScene(scene: Scene) {
    void run({
      operation: { type: "deleteScene", id: scene.id },
      key: `scene:${scene.id}`,
      label: `Delete scene ${scene.name}`,
      surface: "none",
      overlay: (snapshot) => ({
        ...snapshot,
        scenes: snapshot.scenes.filter((s) => s.id !== scene.id),
      }),
      verify: (next) =>
        next.scenes.some((s) => s.id === scene.id)
          ? { status: "mismatch", message: "The scene is still saved." }
          : { status: "confirmed" },
    });
  }
  async function logout() {
    const result = await run({
      operation: { type: "logout" },
      key: "session",
      label: "Sign out of Jarvis",
      surface: "settings",
    });
    if (result) window.location.reload();
  }
  function applyScene(scene: Scene) {
    if (device?.kind === "light")
      void command(
        device.id,
        "scene",
        {
          mode: scene.mode,
          color: scene.color,
          brightness: scene.brightness,
          kelvin: scene.kelvin,
        },
        { label: `Scene ${scene.name}`, ref: scene.id },
      );
  }
  const sceneFeedback = (sceneId: string) => feedback.find((f) => f.ref === sceneId);
  const feedbackFor = (key: string) => feedback.find((f) => f.key === key);
  const isPending = (key: string) => feedbackFor(key)?.status === "pending";
  return {
    state: display,
    device,
    lights,
    rooms,
    activeRoom,
    visible,
    shownDevices,
    blocked: backgroundMoving,
    working: working || backgroundMoving,
    checking,
    pendingDevices,
    feedback,
    feedbackFor,
    sceneFeedback,
    isPending,
    announcement,
    notice,
    dialog,
    draft,
    qr,
    region,
    stale,
    view,
    setView,
    setRoom,
    setSelected,
    setNotice,
    setDialog,
    setRegion,
    command,
    refresh,
    discover,
    fanTask,
    openDevice,
    closeDialog,
    openConnect,
    retry,
    dismiss,
    startLogin,
    pollLogin,
    disconnect,
    saveMetadata,
    setHidden,
    saveScene,
    deleteScene,
    logout,
    applyScene,
  };
}
export type DashboardController = ReturnType<typeof useDashboard>;
