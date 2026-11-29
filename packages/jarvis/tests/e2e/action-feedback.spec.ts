import type { Page, Route } from "@playwright/test";
import { test, expect, card, type Simulation } from "./fixtures";

function holdCommand(simulation: Simulation) {
  let release!: () => void;
  simulation.commandGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    simulation.commandGate = undefined;
    release();
  };
}

const tray = (page: Page) => page.getByRole("region", { name: "Action status" });
const mark = (scope: Page | ReturnType<typeof card>, name: string) =>
  scope.getByRole("img", { name, exact: true });

async function ready(page: Page, simulation: Simulation) {
  await page.goto("/jarvis");
  await expect.poll(() => simulation.reads.length).toBe(3);
  await expect(card(page, "Standing fan").getByRole("switch", { name: "Fan power" })).toBeEnabled();
}

test("fan power shows a static pending clock until a matching reading, then a check", async ({
  page,
  simulation,
}) => {
  await ready(page, simulation);
  const fan = card(page, "Standing fan");
  const power = fan.getByRole("switch", { name: "Fan power" });
  let releaseCommand!: () => void, releaseReading!: () => void;
  const command = new Promise<void>((resolve) => (releaseCommand = resolve));
  const reading = new Promise<void>((resolve) => (releaseReading = resolve));
  let acknowledged = false;
  await page.route("**/api/jarvis", async (route) => {
    if (route.request().method() === "POST") {
      await command;
      acknowledged = true;
    } else if (acknowledged) await reading;
    await route.fallback();
  });
  await power.click();
  await expect(power).toHaveText("Off");
  await expect(power).not.toBeChecked();
  const pending = mark(fan, "Fan power off: waiting for confirmation");
  await expect(pending).toBeVisible();
  // Static symbol: nothing on the mark animates.
  expect(
    await pending.evaluate((node) =>
      [node, ...node.querySelectorAll("*")].every(
        (el) => getComputedStyle(el).animationName === "none",
      ),
    ),
  ).toBe(true);
  releaseCommand();
  await expect.poll(() => simulation.state.devices[0].state.power).toBe(false);
  await expect(pending).toBeVisible();
  releaseReading();
  const confirmed = mark(fan, "Fan power off: confirmed");
  await expect(confirmed).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(power).not.toBeChecked();
  await expect(power).toHaveText("Off");
  // Confirmation is a symbol, never visible text.
  await expect(fan).not.toContainText(/confirmed|applied|success/i);
  await expect(tray(page)).toBeHidden();
  await expect(page.getByRole("status", { name: "Action announcements" })).toHaveText(
    "Fan power off: confirmed",
  );
  expect(simulation.commands).toHaveLength(1);
});

test("a conflicting reading is a mismatch, distinct from lost contact", async ({
  page,
  simulation,
}) => {
  await ready(page, simulation);
  const fan = card(page, "Standing fan");
  const power = fan.getByRole("switch", { name: "Fan power" });
  const acknowledgeOnly = async (route: Route) => {
    // Acknowledged, but the device still reports power on.
    if (route.request().method() === "POST") await route.fulfill({ json: { ok: true } });
    else await route.fallback();
  };
  await page.route("**/api/jarvis", acknowledgeOnly);
  await power.click();
  const mismatch = mark(fan, "Fan power off: device reported a different state");
  await expect(mismatch).toBeVisible();
  await expect(power).toBeChecked();
  await expect(power).toHaveText("On");
  await expect(tray(page).getByRole("alert")).toContainText("requested change was not confirmed");
  await page.unroute("**/api/jarvis", acknowledgeOnly);

  await tray(page).getByRole("button", { name: "Dismiss Fan power off" }).click();
  simulation.failNext = true;
  await power.click();
  const lost = mark(fan, "Fan power off: not confirmed");
  await expect(lost).toBeVisible();
  await expect(mismatch).toHaveCount(0);
  await expect(power).toHaveText("Last on");
  await expect(tray(page).getByRole("alert")).toContainText("Device did not confirm");
});

test("unrelated controls stay usable and queue behind a pending change", async ({
  page,
  simulation,
}) => {
  await ready(page, simulation);
  const release = holdCommand(simulation);
  const fan = card(page, "Standing fan");
  const light = card(page, "Ceiling light");
  await fan.getByRole("switch", { name: "Oscillate" }).click();
  await expect(mark(fan, "Oscillate off: waiting for confirmation")).toBeVisible();
  const lightPower = light.getByRole("switch", { name: "Light power" });
  await expect(lightPower).toBeEnabled();
  await lightPower.click();
  await expect(lightPower).toHaveText("Off");
  await expect(mark(light, "Light power off: waiting for confirmation")).toBeVisible();
  expect(simulation.commands).toHaveLength(1);
  release();
  await expect(mark(fan, "Oscillate off: confirmed")).toBeVisible();
  await expect(mark(light, "Light power off: confirmed")).toBeVisible();
  expect(simulation.commands.map((c) => c.action)).toEqual(["oscillation", "power"]);
});

test("hiding a device removes its card at once and keeps feedback in the tray", async ({
  page,
  simulation,
}) => {
  await ready(page, simulation);
  const release = holdCommand(simulation);
  const light = card(page, "Ceiling light");
  await light.getByText("More controls", { exact: true }).click();
  await light.getByRole("button", { name: "Device settings" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hide device" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(light).toHaveCount(0);
  await expect(mark(page, "Hide Ceiling light: waiting for confirmation")).toBeVisible();
  release();
  await expect(
    tray(page).getByRole("img", { name: "Hide Ceiling light: confirmed" }),
  ).toBeVisible();
  await expect(light).toHaveCount(0);

  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const restore = holdCommand(simulation);
  await page.getByRole("button", { name: "Restore Ceiling light", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Restore Ceiling light", exact: true }),
  ).toHaveCount(0);
  await expect(mark(page, "Restore Ceiling light: waiting for confirmation")).toBeVisible();
  restore();
  await expect(mark(page, "Restore Ceiling light: confirmed")).toBeVisible();
});

test("a failed hide brings the card back and explains why", async ({ page, simulation }) => {
  await ready(page, simulation);
  const release = holdCommand(simulation);
  simulation.failNext = true;
  const light = card(page, "Ceiling light");
  await light.getByText("More controls", { exact: true }).click();
  await light.getByRole("button", { name: "Device settings" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Hide device" }).click();
  await expect(light).toHaveCount(0);
  release();
  await expect(light).toBeVisible();
  await expect(mark(page, "Hide Ceiling light: failed")).toBeVisible();
  await expect(tray(page).getByRole("alert")).toContainText("Refresh before trying again");
});

test("a failed rename reverts but keeps the edits for retry", async ({ page, simulation }) => {
  await ready(page, simulation);
  const release = holdCommand(simulation);
  simulation.failNext = true;
  const light = card(page, "Ceiling light");
  await light.getByText("More controls", { exact: true }).click();
  await light.getByRole("button", { name: "Device settings" }).click();
  await page.getByLabel("Device name").fill("Reading light");
  await page.getByLabel("Room", { exact: true }).fill("Study");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page, "Reading light")).toBeVisible();
  await expect(
    mark(page, "Rename to Reading light · Study: waiting for confirmation"),
  ).toBeVisible();
  release();
  await expect(light).toBeVisible();
  await expect(mark(page, "Rename to Reading light · Study: failed")).toBeVisible();
  await tray(page).getByRole("button", { name: "Edit again" }).click();
  await expect(page.getByLabel("Device name")).toHaveValue("Reading light");
  await expect(page.getByLabel("Room", { exact: true })).toHaveValue("Study");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(mark(page, "Rename to Reading light · Study: confirmed")).toBeVisible();
  await expect(card(page, "Reading light")).toBeVisible();
});

test("scenes save, apply and delete with immediate feedback", async ({ page, simulation }) => {
  await ready(page, simulation);
  await page.getByRole("button", { name: "Scenes", exact: true }).first().click();
  let release = holdCommand(simulation);
  await page.getByRole("button", { name: "Save current light" }).click();
  await page.getByLabel("Scene name").fill("Evening");
  await page.getByRole("button", { name: "Save scene" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Saved scenes" })).toBeVisible();
  await expect(mark(page, "Save scene Evening: waiting for confirmation").first()).toBeVisible();
  release();
  await expect(mark(page, "Save scene Evening: confirmed").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete Evening", exact: true })).toBeEnabled();

  release = holdCommand(simulation);
  await page.getByRole("button", { name: /^Focus/ }).click();
  await expect(tray(page).getByRole("img", { name: /^Scene Focus: waiting/ })).toBeVisible();
  release();
  await expect(tray(page).getByRole("img", { name: "Scene Focus: confirmed" })).toBeVisible();

  release = holdCommand(simulation);
  simulation.failNext = true;
  await page.getByRole("button", { name: "Delete Evening", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete Evening", exact: true })).toHaveCount(0);
  await expect(mark(page, "Delete scene Evening: waiting for confirmation")).toBeVisible();
  release();
  await expect(page.getByRole("button", { name: "Delete Evening", exact: true })).toBeVisible();
  await expect(mark(page, "Delete scene Evening: failed")).toBeVisible();

  release = holdCommand(simulation);
  await page.getByRole("button", { name: "Delete Evening", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete Evening", exact: true })).toHaveCount(0);
  release();
  await expect(mark(page, "Delete scene Evening: confirmed")).toBeVisible();
});

test("refresh, discovery, direction and account actions show their verifiable milestone", async ({
  page,
  simulation,
}) => {
  await ready(page, simulation);
  const fan = card(page, "Standing fan");
  simulation.readDelay = 400;
  await fan.getByRole("button", { name: "Refresh Standing fan" }).click();
  await expect(fan.getByRole("status", { name: "Standing fan state" })).toContainText(
    "Checking device…",
  );
  await expect(fan.getByRole("status", { name: "Standing fan state" })).not.toContainText(
    "Checking device…",
  );
  simulation.readDelay = 0;

  await fan.getByText("More controls", { exact: true }).click();
  await fan.getByRole("button", { name: "Turn right", exact: true }).click();
  await expect(mark(fan, "Turn right: accepted, result cannot be measured")).toBeVisible();
  await expect(fan).toContainText("Estimated");

  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const release = holdCommand(simulation);
  await page.getByRole("button", { name: "Find devices", exact: true }).click();
  await expect(mark(page, "Find devices: waiting for confirmation")).toBeVisible();
  // Leaving the view moves the feedback to the tray.
  await page.getByRole("button", { name: "Home", exact: true }).first().click();
  await expect(
    tray(page).getByRole("img", { name: "Find devices: waiting for confirmation" }),
  ).toBeVisible();
  release();
  await expect(tray(page).getByRole("img", { name: "Find devices: confirmed" })).toBeVisible();

  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const disconnect = holdCommand(simulation);
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await page.getByRole("button", { name: "Disconnect account", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Not connected", { exact: true })).toBeVisible();
  await expect(mark(page, "Disconnect Xiaomi Home: waiting for confirmation")).toBeVisible();
  disconnect();
  await expect(mark(page, "Disconnect Xiaomi Home: confirmed")).toBeVisible();

  const logout = holdCommand(simulation);
  await page.getByRole("button", { name: "Sign out of Jarvis" }).click();
  await expect(mark(page, "Sign out of Jarvis: waiting for confirmation")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out of Jarvis" })).toBeDisabled();
  logout();
});
