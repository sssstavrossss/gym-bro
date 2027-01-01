import { beforeEach, expect, it, vi } from "vitest";
import type { LogEntryResponse, ProfileStateResponse } from "../src/api";
// Loaded before the page below is there: Vue takes one for a real one.
import { nextTick } from "vue";

// What the app has on screen the morning after it was last used (README, Home), on the real stores against a fake server.

const session = new Map<string, string>();
vi.stubGlobal("sessionStorage", {
  getItem: (key: string) => session.get(key) ?? null,
  setItem: (key: string, value: string) => void session.set(key, value),
  removeItem: (key: string) => void session.delete(key),
});
vi.stubGlobal("window", { addEventListener() {}, setTimeout, clearTimeout, setInterval, location: { pathname: "/today" } });
vi.stubGlobal("document", { addEventListener() {}, createElement: () => ({}), visibilityState: "visible" });

const YESTERDAY = "2027-01-01";
const TODAY = "2027-01-02";

const server = vi.hoisted(() => ({
  down: false,
  /** The day its answers are from. Down, the phone has the ones it kept that day. */
  day: "",
  /** The next answer to this call waits for the promise. */
  slow: null as null | { call: string; until: Promise<void> },
  asked: [] as string[],
  birthYear: 1990,
}));

vi.mock("../src/api", async (importOriginal) => {
  const api = await importOriginal<typeof import("../src/api")>();
  async function answer<T>(call: string, value: T, kept = true): Promise<T> {
    server.asked.push(call);
    if (server.down && !kept) throw new api.ServerUnreachable();
    if (server.slow?.call === call) await server.slow.until;
    return value;
  }
  const oats = { id: "oats", localDate: "2027-01-01", time: "20:00", timeZone: "UTC", name: "Fictional oats", amount: 1, unit: "", grams: null, kcal: 400, protein: 30, fat: 5, carbs: 50, source: "quick", foodId: null, groupId: null, idempotencyKey: "oats", deletedAt: null, revision: 1 } as LogEntryResponse;
  const profile = (): ProfileStateResponse => ({
    profile: {
      sex: "male", birthYear: server.birthYear, heightCm: 180, activity: "moderate", goal: "maintain", rateKgPerWeek: null, goalWeightKg: 80,
      proteinSetting: "normal", proteinGramsPerKg: 2, fatSetting: "normal", fatPercent: 25, timeZone: "UTC", timeZoneFollowsDevice: true, weightUnit: "kg", heightUnit: "cm",
    },
    weight: { asOf: server.day },
    targets: null,
    citation: "",
  }) as unknown as ProfileStateResponse;
  return {
    ...api,
    listLogDays: () => answer("days", { today: server.day, setupDate: "2026-12-01", loggedDates: ["2027-01-01"] }),
    listLogEntries: (date: string) => answer(`entries ${date}`, { localDate: date, revision: 1, entries: date === oats.localDate ? [oats] : [] }, date === oats.localDate),
    getTargets: (date: string) => answer("targets", { date, targets: null, firstTargetDate: null }),
    getDayStatus: (date: string) => answer("status", { localDate: date, complete: false, fasting: false }),
    getProfile: () => answer("profile", profile(), session.get("profile kept") !== "no"),
    putProfile: async (body: { birthYear: number }) => {
      server.birthYear = body.birthYear;
      return answer("save", profile());
    },
    getWeightChart: () => answer("chart", null),
    listWeighIns: () => answer("weigh-ins", { weighIns: [] }),
    previewTargets: () => answer("preview", null),
    ping: () => answer("ping", undefined, false),
  };
});

beforeEach(() => {
  session.clear();
  Object.assign(server, { down: false, day: YESTERDAY, slow: null, asked: [], birthYear: 1990 });
  vi.useFakeTimers({ now: new Date(`${YESTERDAY}T21:00:00Z`), toFake: ["Date"] });
  vi.resetModules();
});

/** The app as it was left last night: today and the profile are loaded. */
async function lastNight() {
  const [log, { dayNow }, profile, { boot }, { startSync }, connection] = await Promise.all([
    import("../src/state/log"), import("../src/state/newDay"), import("../src/state/profile"), import("../src/state/boot"), import("../src/state/sync"), import("../src/state/connection"),
  ]);
  boot.accountId = "ann";
  await profile.loadProfile();
  startSync("ann");
  await log.loadToday();
  await log.loadDay(dayNow.value);
  expect(log.viewed.entries.map((row) => row.name)).toEqual(["Fictional oats"]);
  server.asked = [];
  return {
    ...log, ...profile, ...connection, dayNow,
    morning: () => { vi.setSystemTime(new Date(`${TODAY}T07:00:00Z`)); server.day = server.down ? YESTERDAY : TODAY; dayNow.value = TODAY; },
    settled: () => vi.waitFor(() => { expect(log.log.loading).toBe(false); expect(log.viewed.pendingDate).toBe(""); }),
  };
}

function holdNext(call: string): () => void {
  let release = () => {};
  server.slow = { call, until: new Promise<void>((done) => { release = done; }) };
  return release;
}

it("asks for the new day, the profile and nothing twice", async () => {
  const { morning, settled, log, profile } = await lastNight();
  morning();
  await settled();
  await vi.waitFor(() => expect(profile.weight?.asOf).toBe(TODAY));
  expect(log.date).toBe(TODAY);
  expect(server.asked.filter((call) => call === "profile" || call.startsWith("entries"))).toEqual([`entries ${TODAY}`, "profile"]);
});

it("is on the new day with no signal, though the week it kept says it's still yesterday", async () => {
  const { morning, settled, loadDay, log, viewed, noteNoAnswer } = await lastNight();
  server.down = true;
  noteNoAnswer();
  morning();
  await loadDay(TODAY);
  await settled();
  expect({ shown: viewed.date, today: log.date, entries: viewed.entries.length + log.entries.length }).toEqual({ shown: TODAY, today: TODAY, entries: 0 });
});

it("weighs in on the new day once it's back online, with a profile kept from yesterday", async () => {
  const { morning, noteNoAnswer, noteAnswer, profile, weighInToday } = await lastNight();
  server.down = true;
  noteNoAnswer();
  morning();
  await vi.waitFor(() => expect(server.asked).toContain("weigh-ins"));
  expect([weighInToday(), profile.weight?.asOf]).toEqual([TODAY, YESTERDAY]);
  Object.assign(server, { down: false, day: TODAY });
  noteAnswer();
  await vi.waitFor(() => expect(profile.weight?.asOf).toBe(TODAY));
});

it("finishes loading the day that was asked for when the server comes back meanwhile", async () => {
  const { morning, settled, loadDay, catchUp, viewed } = await lastNight();
  morning();
  const release = holdNext("targets");
  const loading = loadDay(TODAY);
  await vi.waitFor(() => expect(server.asked).toContain("targets"));
  const back = catchUp();
  release();
  await Promise.all([loading, back]);
  await settled();
  expect(viewed.date).toBe(TODAY);
});

it("keeps what's typed on the profile while the new day's is on its way", async () => {
  const { loadProfile, profile } = await lastNight();
  const release = holdNext("profile");
  const loading = loadProfile();
  profile.form.birthYear = "1985";
  await nextTick();
  release();
  await loading;
  expect(profile.form.birthYear).toBe("1985");
  await nextTick();
  await loadProfile();
  expect(profile.form.birthYear).toBe("1985");
});

it("keeps a profile saved while the new day's was on its way", async () => {
  const { loadProfile, commitProfile, profile } = await lastNight();
  const release = holdNext("profile");
  const loading = loadProfile();
  profile.form.birthYear = "1985";
  await nextTick();
  expect(await commitProfile()).toBe(true);
  release();
  await loading;
  expect([profile.saved?.birthYear, profile.form.birthYear]).toEqual([1985, "1985"]);
});

it("stays set up when a later load can't reach the server and the phone kept no profile", async () => {
  const { loadProfile, profile } = await lastNight();
  server.down = true;
  session.set("profile kept", "no");
  await loadProfile();
  expect([profile.hasSaved, profile.offline]).toEqual([true, true]);
});
