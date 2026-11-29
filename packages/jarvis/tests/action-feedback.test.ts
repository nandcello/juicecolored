import { describe, expect, it } from "vitest";
import { controlKey, controlLabel, isFailure, statusName } from "../src/lib/action-feedback";
import fixture from "./fixtures/home.json" with { type: "json" };
import type { Device } from "../src/lib/domain";

const [fan, light] = fixture.devices as Device[];

describe("action feedback", () => {
  it("groups controls that change the same reported property", () => {
    expect(controlKey("a", "timer")).toBe(controlKey("a", "cancelTimer"));
    expect(controlKey("a", "color")).toBe(controlKey("a", "temperature"));
    expect(controlKey("a", "scene")).toBe("a:appearance");
    expect(controlKey("a", "power")).not.toBe(controlKey("b", "power"));
  });
  it("names actions and statuses for assistive technology", () => {
    expect(controlLabel(fan, "power", { on: false })).toBe("Fan power off");
    expect(controlLabel(light, "brightness", { brightness: 40 })).toBe("Brightness 40%");
    expect(statusName({ label: "Fan power off", status: "pending" })).toBe(
      "Fan power off: waiting for confirmation",
    );
    expect(statusName({ label: "Turn left", status: "accepted" })).toMatch(/cannot be measured/);
  });
  it("separates success from mismatch and uncertainty", () => {
    expect(isFailure("confirmed")).toBe(false);
    expect(isFailure("accepted")).toBe(false);
    expect(isFailure("mismatch")).toBe(true);
    expect(isFailure("uncertain")).toBe(true);
  });
});
