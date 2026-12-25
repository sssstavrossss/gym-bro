import { beforeEach, expect, it, vi } from "vitest";
import type { ProfileBody, ProfileResponse } from "../src/api";

const api = vi.hoisted(() => ({ putProfile: vi.fn(), previewTargets: vi.fn() }));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  putProfile: api.putProfile,
  previewTargets: api.previewTargets,
}));

const { ApiError } = await import("../src/api");
const { commitProfile, formFromProfile, profile, saveRate } = await import("../src/state/profile");

const start: ProfileResponse = {
  sex: "male", birthYear: 1990, heightCm: 182, activity: "moderate", goal: "lose", rateKgPerWeek: 0.75, goalWeightKg: 80,
  proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25,
  timeZone: "UTC", timeZoneFollowsDevice: true, weightUnit: "kg", heightUnit: "cm",
};

/** What the server has: each save replaces all of it, once it's answered. */
let server: ProfileResponse;
let waiting: (() => void)[] = [];
const answerNext = async () => {
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  waiting.shift()!();
};

beforeEach(() => {
  // The form's preview waits on a timer.
  vi.stubGlobal("window", globalThis);
  server = start;
  waiting = [];
  api.previewTargets.mockReset().mockResolvedValue(null);
  api.putProfile.mockReset().mockImplementation((body: ProfileBody) => new Promise((done) => {
    waiting.push(() => {
      server = { ...server, ...body } as ProfileResponse;
      done({ profile: server, weight: null, targets: null, citation: "" });
    });
  }));
  profile.saved = start;
  profile.form = formFromProfile(start);
  profile.saving = false;
});

it("keeps an edit that was still saving when the rate changes", async () => {
  profile.form.goalWeight = "78";
  const edit = commitProfile();
  const rate = saveRate(0.5);
  await answerNext();
  await answerNext();
  await Promise.all([edit, rate]);
  expect(server).toMatchObject({ goalWeightKg: 78, rateKgPerWeek: 0.5 });
  expect(profile.form).toMatchObject({ goalWeight: "78", rate: "0.5" });
});

it("keeps the new rate when something else is edited while it saves", async () => {
  const rate = saveRate(0.5);
  profile.form.goalWeight = "78";
  const edit = commitProfile();
  await answerNext();
  await answerNext();
  await Promise.all([edit, rate]);
  expect(server).toMatchObject({ goalWeightKg: 78, rateKgPerWeek: 0.5 });
});

it("lets a rate picked on the profile meanwhile win", async () => {
  const rate = saveRate(0.5);
  profile.form.rate = "0.25";
  const edit = commitProfile();
  await answerNext();
  await answerNext();
  await Promise.all([edit, rate]);
  expect(server.rateKgPerWeek).toBe(0.25);
  expect(profile.form.rate).toBe("0.25");
});

it("saves the edit even when the rate couldn't be", async () => {
  api.putProfile.mockRejectedValueOnce(new ApiError("No.", 400));
  const rate = saveRate(0.5);
  profile.form.goalWeight = "78";
  const edit = commitProfile();
  await expect(rate).rejects.toThrow("No.");
  await answerNext();
  await edit;
  expect(server).toMatchObject({ goalWeightKg: 78, rateKgPerWeek: 0.75 });
  expect(profile.saving).toBe(false);
});

it("doesn't undo over a rate or a goal picked since", async () => {
  profile.saved = { ...start, rateKgPerWeek: 1 };
  await expect(saveRate(0.75, 0.5)).rejects.toThrow("has changed since");
  profile.saved = { ...start, goal: "gain", rateKgPerWeek: 0.5 };
  await expect(saveRate(0.75, 0.5)).rejects.toThrow("has changed since");
  expect(api.putProfile).not.toHaveBeenCalled();
});
