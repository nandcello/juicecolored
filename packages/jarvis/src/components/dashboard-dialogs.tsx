"use client";

import Image from "next/image";
import * as stylex from "@stylexjs/stylex";
import { ArrowRight, ArrowUpRight, EyeOff } from "lucide-react";
import { Modal, ui } from "./ui";
import { MarkSlot } from "./action-status";
import type { DashboardController } from "./use-dashboard";
import c from "./dashboard.module.css";

const s = stylex.create({
  actionRow: { display: "flex", alignItems: "center", gap: 10 },
  grow: { flexGrow: 1 },
});

export function DashboardDialogs({ controller }: { controller: DashboardController }) {
  const {
    state,
    device,
    dialog,
    closeDialog,
    blocked,
    feedbackFor,
    draft,
    qr,
    region,
    setRegion,
    startLogin,
    pollLogin,
    setDialog,
    notice,
  } = controller;
  const login = feedbackFor("login");
  const loginPending = login?.status === "pending";
  const metadataDraft = draft?.kind === "metadata" && draft.id === device?.id ? draft : undefined;
  const sceneDraft = draft?.kind === "saveScene" && draft.id === device?.id ? draft : undefined;
  return (
    <>
      {dialog === "connect" ? (
        <Modal
          title={state.connected ? "Your Xiaomi connection" : "Connect Xiaomi Home"}
          onClose={closeDialog}
        >
          <div {...stylex.props(ui.stack)}>
            <p {...stylex.props(ui.muted)}>
              Choose the region used by your Xiaomi Home account. For the Philippines, use
              Singapore.
            </p>
            <label {...stylex.props(ui.label)}>
              Account region
              <select
                disabled={loginPending || !!qr}
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                {...stylex.props(ui.input)}
              >
                <option value="sg">Singapore / Philippines</option>
                <option value="cn">Mainland China</option>
                <option value="de">Europe</option>
                <option value="us">United States</option>
                <option value="in">India</option>
                <option value="tw">Taiwan</option>
              </select>
            </label>
            {qr ? (
              <>
                <div className={c.qr}>
                  {/* Xiaomi's short-lived, authenticated QR image cannot use the shared image optimizer. */}
                  <Image
                    unoptimized
                    src={qr.image}
                    width="240"
                    height="240"
                    alt="Scan this sign-in code using Xiaomi Home"
                  />
                </div>
                <p {...stylex.props(ui.muted)}>
                  In Xiaomi Home, tap <strong>+ → Scan</strong> and approve this sign-in. This code
                  expires at{" "}
                  {new Date(qr.expires).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  .
                </p>
                <div {...stylex.props(s.actionRow)}>
                  <button
                    disabled={loginPending}
                    onClick={pollLogin}
                    {...stylex.props(ui.button, ui.primary, s.grow)}
                  >
                    I’ve scanned the code
                    <ArrowRight size={16} />
                  </button>
                  <MarkSlot feedback={login} />
                </div>
                <button
                  disabled={loginPending}
                  onClick={startLogin}
                  {...stylex.props(ui.button, ui.ghost)}
                >
                  Create a new code
                </button>
              </>
            ) : (
              <>
                <div {...stylex.props(s.actionRow)}>
                  <button
                    disabled={loginPending || blocked}
                    onClick={startLogin}
                    {...stylex.props(ui.button, ui.primary, s.grow)}
                  >
                    Connect with Xiaomi Home
                    <ArrowUpRight size={16} />
                  </button>
                  <MarkSlot feedback={login} />
                </div>
                <p {...stylex.props(ui.muted)}>
                  Xiaomi handles sign-in. Jarvis never asks for your Xiaomi password. Reconnect here
                  if Xiaomi expires the connection.
                </p>
                {state.connected ? (
                  <button
                    disabled={loginPending}
                    onClick={() => setDialog("disconnect")}
                    {...stylex.props(ui.button, ui.ghost)}
                  >
                    Disconnect Xiaomi Home
                  </button>
                ) : null}
              </>
            )}
            {login && login.status !== "pending" && login.message ? (
              <p role="alert" {...stylex.props(ui.muted)}>
                {login.message}
              </p>
            ) : notice ? (
              <p role={notice.error ? "alert" : "status"} {...stylex.props(ui.muted)}>
                {notice.text}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
      {dialog === "save" && device ? (
        <Modal title="Save light as a scene" onClose={closeDialog}>
          <form
            {...stylex.props(ui.stack)}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              controller.saveScene(device.id, data.get("name") as string);
            }}
          >
            <p {...stylex.props(ui.muted)}>
              Save the light’s current brightness and color. Jarvis reads the bulb before saving.
            </p>
            <label {...stylex.props(ui.label)}>
              Scene name
              <input
                autoFocus
                name="name"
                placeholder="Sunday morning"
                defaultValue={sceneDraft?.name}
                required
                maxLength={40}
                {...stylex.props(ui.input)}
              />
            </label>
            <button {...stylex.props(ui.button, ui.primary)}>Save scene</button>
          </form>
        </Modal>
      ) : null}
      {dialog === "device" && device ? (
        <Modal title="Device settings" onClose={closeDialog}>
          <form
            {...stylex.props(ui.stack)}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              controller.saveMetadata(
                device.id,
                (data.get("name") as string).trim(),
                (data.get("room") as string).trim(),
              );
            }}
          >
            <label {...stylex.props(ui.label)}>
              Device name
              <input
                name="name"
                defaultValue={metadataDraft?.name ?? device.name}
                required
                maxLength={60}
                {...stylex.props(ui.input)}
              />
            </label>
            <label {...stylex.props(ui.label)}>
              Room
              <input
                name="room"
                defaultValue={metadataDraft?.room ?? device.room}
                required
                maxLength={40}
                {...stylex.props(ui.input)}
              />
            </label>
            <p {...stylex.props(ui.muted)}>These names organize your devices inside Jarvis.</p>
            <button {...stylex.props(ui.button, ui.primary)}>Save changes</button>
            <button
              type="button"
              disabled={blocked}
              onClick={() => controller.setHidden(device.id, true)}
              {...stylex.props(ui.button, ui.ghost)}
            >
              <EyeOff size={16} />
              Hide device
            </button>
          </form>
        </Modal>
      ) : null}
      {dialog === "disconnect" ? (
        <Modal title="Disconnect Xiaomi Home?" onClose={closeDialog}>
          <div {...stylex.props(ui.stack)}>
            <p {...stylex.props(ui.muted)}>
              Jarvis will remove its Xiaomi credentials and device list. Your saved scenes stay
              here. You can reconnect with a new QR code.
            </p>
            <button
              disabled={blocked}
              onClick={controller.disconnect}
              {...stylex.props(ui.button, ui.danger)}
            >
              Disconnect account
            </button>
          </div>
        </Modal>
      ) : null}
      {dialog === "help" ? (
        <Modal title="Help" onClose={closeDialog}>
          <div {...stylex.props(ui.stack)}>
            <p {...stylex.props(ui.muted)}>
              <strong>Connect your devices</strong>
              <br />
              Add your Yeelight or fan to Xiaomi Home first. Then connect the same Xiaomi account in
              Jarvis. Your device must be powered and online.
            </p>
            <p {...stylex.props(ui.muted)}>
              <strong>Keep things current</strong>
              <br />
              Jarvis reads one visible device each minute, rotating through your devices while this
              page is visible. Use Refresh for an immediate reading. A timeout may mean a command
              arrived but its confirmation did not; refresh before retrying.
            </p>
            <p {...stylex.props(ui.muted)}>
              <strong>Still in Xiaomi Home</strong>
              <br />
              Wi-Fi setup, firmware, sharing, music sync and recurring automations.
            </p>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
