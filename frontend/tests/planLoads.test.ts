import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiftTry, Plans } from "../src/api";
import type { Plan } from "../src/lib/plan";

const api = vi.hoisted(() => ({ getPlans: vi.fn(), deletePlanLighter: vi.fn() }));
vi.mock("../src/api", async (original) => ({ ...await original<object>(), ...api }));

const { keepPlans, loadPlan, plan, setLighter } = await import("../src/state/plan");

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

  it("reads what's being tried again after a change that can end it", async () => {
    keepPlans(plans(1, [LIGHTER]));
    api.deletePlanLighter.mockResolvedValue(plans(1).plans[0]);
    api.getPlans.mockResolvedValue(plans(1));
    expect(await setLighter("gym", null)).toBeNull();
    await vi.waitFor(() => expect(plan.tries).toEqual([]));
  });
});
