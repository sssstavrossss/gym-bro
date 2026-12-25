import { expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getTrainingNumbers: vi.fn() }));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  getTrainingNumbers: api.getTrainingNumbers,
}));

const { keepNumbers, numbersVersion, refreshNumbers, trainingNumbers } = await import("../src/state/behind");

const answer = (to: string) => ({ to }) as never;

it("drops Home's answer from before a refresh, however late it lands", async () => {
  const before = numbersVersion();
  api.getTrainingNumbers.mockResolvedValueOnce(answer("after"));
  await refreshNumbers();
  keepNumbers(answer("before"), before);
  expect(trainingNumbers.value?.to).toBe("after");
});

it("keeps Home's answer when the refresh fails", async () => {
  const before = numbersVersion();
  api.getTrainingNumbers.mockRejectedValueOnce(new Error("offline"));
  await refreshNumbers();
  keepNumbers(answer("home"), before);
  expect(trainingNumbers.value?.to).toBe("home");
});
