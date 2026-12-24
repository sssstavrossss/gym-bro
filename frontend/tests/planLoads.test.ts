import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiftTry, Plans } from "../src/api";
import type { Plan } from "../src/lib/plan";

const api = vi.hoisted(() => ({ getPlans: vi.fn(), putPlanLighter: vi.fn(), deletePlanLighter: vi.fn(), putBlockReview: vi.fn() }));
vi.mock("../src/api", async (original) => ({ ...await original<object>(), ...api }));

const { ServerUnreachable } = await import("../src/api");
const { keepPlans, loadPlan, markReview, plan, setLighter } = await import("../src/state/plan");

const LIGHTER: LiftTry = { exerciseId: "bench", planId: "gym", kind: "lighter", state: "trying", from: "2026-12-21", until: "2026-12-28" };
const plans = (lastPosition: number, tries: LiftTry[] = []): Plans => ({ plans: [{ id: "gym", kind: "gym", workouts: [], lastPosition } as unknown as Plan], week: [], tries });

describe("the plans as they load", () => {
  beforeEach(() => {
    api.getPlans.mockReset();
    keepPlans(plans(1));
  });

  it("asks again for a load an answer overtook, so neither is lost", async () => {
    let land = (_body: Plans) => {};
    api.getPlans.mockReturnValueOnce(new Promise<Plans>((done) => { land = done; })).mockResolvedValueOnce(plans(3, [LIGHTER]));
    const loading = loadPlan();
    keepPlans(plans(1, [LIGHTER]));
    land(plans(2));
    await loading;
    expect(plan.plans[0].lastPosition).toBe(3);
    expect(plan.tries).toEqual([LIGHTER]);
  });

  it("never brings back the plan from before a change", async () => {
    let land = (_body: Plans) => {};
    api.getPlans.mockReturnValueOnce(new Promise<Plans>((done) => { land = done; })).mockResolvedValueOnce(plans(2));
    const loading = loadPlan();
    api.deletePlanLighter.mockResolvedValue(plans(2).plans[0]);
    await setLighter("gym", null);
    land(plans(1));
    await loading;
    expect(plan.plans[0].lastPosition).toBe(2);
  });

  it("never offers a review again that was opened while the plans loaded", async () => {
    const due = plans(1);
    due.plans[0].review = { block: 1, verdict: "worked", weeks: 6 };
    keepPlans(due);
    let land = (_body: Plans) => {};
    api.getPlans.mockReturnValueOnce(new Promise<Plans>((done) => { land = done; })).mockResolvedValueOnce(plans(1));
    const loading = loadPlan();
    api.putBlockReview.mockResolvedValue(undefined);
    expect(await markReview("gym", 1, null)).toBeNull();
    land(due);
    await loading;
    expect(plan.plans[0].review ?? null).toBeNull();
  });

  it("reads what's being tried again after a change that can end it", async () => {
    keepPlans(plans(1, [LIGHTER]));
    api.putPlanLighter.mockResolvedValue(plans(1).plans[0]);
    api.getPlans.mockResolvedValue(plans(1));
    expect(await setLighter("gym", 8)).toBeNull();
    await vi.waitFor(() => expect(plan.tries).toEqual([]));
  });

  it("shows a try again once its exercise is changed back by hand", async () => {
    // Changed by hand, the exercise left the try out: nothing here says there was one.
    keepPlans(plans(1, []));
    api.putPlanLighter.mockResolvedValue(plans(1).plans[0]);
    api.getPlans.mockResolvedValue(plans(1, [LIGHTER]));
    expect(await setLighter("gym", 8)).toBeNull();
    await vi.waitFor(() => expect(plan.tries).toEqual([LIGHTER]));
  });

  it("ends a lighter week being tried at once when the week is undone", async () => {
    const reps: LiftTry = { ...LIGHTER, exerciseId: "row", kind: "reps" };
    keepPlans(plans(1, [LIGHTER, reps]));
    api.deletePlanLighter.mockResolvedValue(plans(1).plans[0]);
    api.getPlans.mockReturnValue(new Promise(() => {}));
    await setLighter("gym", null);
    expect(plan.tries).toEqual([reps]);
  });

  it("keeps a change when the connection goes right after it", async () => {
    keepPlans(plans(1, [LIGHTER]));
    api.putPlanLighter.mockResolvedValue(plans(2).plans[0]);
    // The copy kept for offline is from before the change.
    api.getPlans.mockImplementation((orKept = true) => (orKept ? Promise.resolve(plans(1)) : Promise.reject(new ServerUnreachable())));
    await setLighter("gym", 8);
    await loadPlan();
    expect(plan.plans[0].lastPosition).toBe(2);
    expect(plan.state).toBe("ready");
  });
});
