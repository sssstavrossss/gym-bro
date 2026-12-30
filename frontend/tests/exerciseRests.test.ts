import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ putSettings: vi.fn() }));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  putSettings: api.putSettings,
}));

const { ApiError, ServerUnreachable } = await import("../src/api");
const { profile } = await import("../src/state/profile");
const { rememberedRest, rememberRest, resetRests, sendRests } = await import("../src/state/exerciseRests");

/** The server's answer: what was saved merged with what was sent. */
let server: Record<string, number> = {};
function answering() {
  api.putSettings.mockImplementation(async (body: { exerciseRests: Record<string, number | null> }) => {
    for (const [id, seconds] of Object.entries(body.exerciseRests)) {
      if (seconds == null) delete server[id];
      else server[id] = seconds;
    }
    return { exerciseRests: { ...server } };
  });
}

beforeEach(() => {
  resetRests();
  api.putSettings.mockReset();
  server = {};
  profile.saved = { exerciseRests: { "barbell-squat": 240 } } as never;
});

it("reads the account's rests, and a change shows at once and is saved merged", async () => {
  answering();
  expect(rememberedRest("barbell-squat")).toBe(240);
  expect(rememberedRest("pullups")).toBeNull();
  rememberRest("pullups", 120);
  expect(rememberedRest("pullups")).toBe(120);
  await sendRests();
  expect(api.putSettings).toHaveBeenCalledWith({ exerciseRests: { pullups: 120 } });
  expect(profile.saved?.exerciseRests).toEqual({ pullups: 120 });
  expect(rememberedRest("pullups")).toBe(120);
});

it("forgets one with null, over the account's", async () => {
  answering();
  server = { "barbell-squat": 240 };
  rememberRest("barbell-squat", null);
  expect(rememberedRest("barbell-squat")).toBeNull();
  await sendRests();
  expect(profile.saved?.exerciseRests).toEqual({});
});

it.each([
  ["made offline", new ServerUnreachable()],
  ["the server failed on", new ApiError("Something went wrong.", 500)],
])("keeps a change %s and sends it next time", async (_, failure) => {
  api.putSettings.mockRejectedValueOnce(failure);
  rememberRest("pullups", 90);
  await sendRests();
  expect(rememberedRest("pullups")).toBe(90);
  answering();
  await sendRests();
  expect(api.putSettings).toHaveBeenLastCalledWith({ exerciseRests: { pullups: 90 } });
  expect(server).toEqual({ pullups: 90 });
});

it("drops one the server turns away, so it can't hold up the others", async () => {
  api.putSettings.mockRejectedValueOnce(new ApiError("A rest is an exercise from the library and 0 to 600 seconds.", 400));
  rememberRest("not-an-exercise", 60);
  await sendRests();
  expect(rememberedRest("not-an-exercise")).toBeNull();
  answering();
  await sendRests();
  expect(api.putSettings).toHaveBeenCalledTimes(1);
});
