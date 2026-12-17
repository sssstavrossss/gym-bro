import { markRaw, reactive } from "vue";
import {
  ApiError, deleteImportedPlan, getFromWorkouts, getImportedPlans, postImportedPlan, postImportedStart, postImportFit, postPlanRead, postSharedSave, putImportedPlan,
  ServerUnreachable,
} from "../api";
import { draftName, filesProblem, textProblem, type CheckOrigin, type FromWorkouts, type ImportDraft, type ImportedPlan, type ImportFit, type ImportSource } from "../lib/imports";
import { withSaved, type PlanKindId } from "../lib/plan";
import { base64Of } from "../lib/photo";
import { PHOTO_UNREADABLE, shrinkPhoto, type MealPhoto } from "../photo/mealPhoto";
import { describe } from "./describe";
import { loadPastPlans, plan, PLAN_BUSY, PLAN_OFFLINE, undoLibraryPlan } from "./plan";
import { shared } from "./share";
import { toastError } from "../ui";

// Importing a plan (docs/training.md → Importing a plan). Plans kept under Imported; the import sheet's words, photos
// or PDF (on the phone until they're sent, and never kept after); and the check page's plan, which Pick a match changes.

export const IMPORT_OFFLINE = "You're offline. Importing a plan needs a connection.";

const problem = (error: unknown, offline = IMPORT_OFFLINE) => (error instanceof ApiError ? error.message : offline);

/** Plans kept under Imported, newest first, and how many can be kept. */
export const imported = reactive({
  plans: [] as ImportedPlan[],
  max: 30,
  state: "idle" as "idle" | "loading" | "ready" | "failed",
});

let listSeq = 0;

export async function loadImported(): Promise<void> {
  const at = ++listSeq;
  if (!imported.plans.length) imported.state = "loading";
  try {
    const found = await getImportedPlans();
    if (at !== listSeq) return;
    imported.plans = markRaw(found.plans);
    imported.max = found.max;
    imported.state = "ready";
  } catch {
    if (at === listSeq && imported.state !== "ready") imported.state = "failed";
  }
}

/** One kept plan in the list, as the server sends it back after a change. */
function keep(saved: ImportedPlan): void {
  listSeq++;
  const others = imported.plans.filter((item) => item.id !== saved.id);
  imported.plans = markRaw([saved, ...others].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  imported.state = "ready";
}

// ---------- The import sheet: what you bring in ----------

/** A PDF picked to send: its name, its pages when they can be counted, and the file as base64. */
export interface PickedPdf {
  name: string;
  pages: number;
  bytes: number;
  data: string;
}

export const importing = reactive({
  kind: "gym" as PlanKindId,
  text: "",
  photos: [] as MealPhoto[],
  pdf: null as PickedPdf | null,
  /** Photos are being shrunk, or a PDF read: Read waits. */
  addingFiles: false,
  reading: false,
  /** Why the last read found no plan, or couldn't read: shown above the example. */
  error: "",
  /** Reads left today, after the last read. */
  left: null as number | null,
  /** From your workouts, for `foundKind`. */
  found: null as FromWorkouts | null,
  foundKind: null as PlanKindId | null,
  foundState: "idle" as "idle" | "loading" | "ready" | "failed",
});

let readGen = 0;
let foundSeq = 0;

/** A fresh sheet for a kind: nothing typed or picked, and From your workouts asked again (the promise is its answer). */
export function resetImporting(kind: PlanKindId): Promise<FromWorkouts | null> {
  readGen++;
  Object.assign(importing, { kind, text: "", photos: [], pdf: null, addingFiles: false, reading: false, error: "" });
  return loadFound(kind);
}

export async function loadFound(kind: PlanKindId): Promise<FromWorkouts | null> {
  const at = ++foundSeq;
  if (importing.foundKind !== kind) importing.found = null;
  importing.foundKind = kind;
  importing.foundState = "loading";
  try {
    const found = markRaw(await getFromWorkouts(kind));
    if (at !== foundSeq) return null;
    importing.found = found;
    importing.foundState = "ready";
    return found;
  } catch {
    if (at === foundSeq) importing.foundState = "failed";
    return null;
  }
}

/** A PDF's pages, counted roughly as the server does, so the row can say "4 pages"; 0 when it can't tell. */
export function pdfPages(bytes: Uint8Array): number {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
}

async function readPdf(file: File): Promise<PickedPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return { name: file.name || "Plan.pdf", pages: pdfPages(bytes), bytes: file.size, data: base64Of(url) };
}

/** Photos or a PDF picked: photos are shrunk on the phone; returns what's wrong with them, or "". */
export async function addFiles(files: readonly File[]): Promise<string> {
  if (!files.length || importing.addingFiles) return "";
  const pdfs = files.filter((file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name));
  const images = files.filter((file) => !pdfs.includes(file));
  const wrong = filesProblem(importing.photos.length + images.length, (importing.pdf ? 1 : 0) + pdfs.length, pdfs[0]?.size ?? 0);
  if (wrong) return wrong;
  const gen = readGen;
  importing.addingFiles = true;
  try {
    if (pdfs.length) {
      const pdf = await readPdf(pdfs[0]);
      if (gen === readGen) importing.pdf = pdf;
    }
    for (const image of images) {
      const photo = await shrinkPhoto(image);
      if (gen !== readGen) return "";
      importing.photos = [...importing.photos, markRaw(photo)];
    }
    return "";
  } catch {
    return PHOTO_UNREADABLE;
  } finally {
    if (gen === readGen) importing.addingFiles = false;
  }
}

export function removePhoto(at: number): void {
  importing.photos = importing.photos.filter((_, index) => index !== at);
}

export function removePdf(): void {
  importing.pdf = null;
}

/** There's something to read, and nothing is on its way. */
export function canRead(): boolean {
  return !importing.reading && !importing.addingFiles && (importing.text.trim().length > 0 || importing.photos.length > 0 || !!importing.pdf);
}

/** Reads the plan; true when the check page has it. A plan that isn't one, or can't be read, says why on the sheet. */
export async function readPlan(): Promise<boolean> {
  if (!canRead()) return false;
  const tooLong = textProblem(importing.text);
  if (tooLong) {
    importing.error = tooLong;
    return false;
  }
  const gen = ++readGen;
  importing.reading = true;
  importing.error = "";
  try {
    const read = await postPlanRead({
      kind: importing.kind,
      text: importing.text.trim(),
      photos: importing.photos.map((photo) => ({ mediaType: photo.mediaType, data: photo.data })),
      pdf: importing.pdf ? { data: importing.pdf.data } : null,
    });
    if (gen !== readGen) return false;
    importing.left = read.left;
    describe.left = read.left;
    openCheck("read", read.source, read.photos, read.draft, read.fit, null);
    return true;
  } catch (error) {
    if (gen !== readGen) return false;
    importing.error = error instanceof ApiError ? error.message : error instanceof ServerUnreachable ? "Server unreachable, try again." : "Couldn't read the plan. Try again.";
    return false;
  } finally {
    if (gen === readGen) importing.reading = false;
  }
}

// ---------- The check page ----------

export const check = reactive({
  origin: "read" as CheckOrigin,
  source: "text" as ImportSource,
  photos: null as number | null,
  draft: null as ImportDraft | null,
  fit: null as ImportFit | null,
  /** The kept plan open on the page, or null for one read or made. */
  savedId: null as string | null,
  /** Fitting again after a change, or saving one. */
  fitting: false,
  saving: false,
});

let fitSeq = 0;
let fitTimer: ReturnType<typeof setTimeout> | null = null;

function openCheck(origin: CheckOrigin, source: ImportSource, photos: number | null, draft: ImportDraft, fit: ImportFit, savedId: string | null): void {
  fitSeq++;
  if (fitTimer) clearTimeout(fitTimer);
  Object.assign(check, { origin, source, photos, draft: markRaw(draft), fit: markRaw(fit), savedId, fitting: false, saving: false });
}

/** An empty page, while a kept plan or From your workouts is on its way. */
export function clearCheck(): void {
  fitSeq++;
  if (fitTimer) clearTimeout(fitTimer);
  Object.assign(check, { origin: "read", source: "text", photos: null, draft: null, fit: null, savedId: null, fitting: false, saving: false });
}

/** From your workouts, on the check page. False when there isn't enough to go on. */
export function openFound(): boolean {
  const found = importing.found;
  if (!found?.enough || !found.draft || !found.fit) return false;
  openCheck("workouts", "workouts", null, found.draft, found.fit, null);
  return true;
}

/** A kept plan, on the check page again. */
export function openSaved(saved: ImportedPlan): void {
  openCheck("saved", saved.source, saved.photos, saved.draft, saved.fit, saved.id);
}

/** The kept plan by its id, from the list. */
export const importedById = (id: string | null) => (id ? imported.plans.find((item) => item.id === id) ?? null : null);

/**
 * A change on the check page (a match picked, left out, the name or the days): shown at once and fitted again. A kept
 * plan keeps the change on the server; a plan read or made is only fitted, until it's saved.
 */
export function changeDraft(next: ImportDraft, wait = 0): void {
  check.draft = markRaw(next);
  const at = ++fitSeq;
  if (fitTimer) clearTimeout(fitTimer);
  const run = async () => {
    fitTimer = null;
    check.fitting = true;
    try {
      if (check.savedId) {
        const saved = await putImportedPlan(check.savedId, next, check.source);
        keep(saved);
        if (at === fitSeq) check.fit = markRaw(saved.fit);
      } else {
        const fit = await postImportFit(next, check.source);
        if (at === fitSeq) check.fit = markRaw(fit);
      }
    } catch (error) {
      if (at === fitSeq) toastError(problem(error));
    } finally {
      if (at === fitSeq) check.fitting = false;
    }
  };
  if (wait) fitTimer = setTimeout(() => void run(), wait);
  else void run();
}

/** Your training changed: the page's plan fitted again (a kept one, as the list now sends it). */
export async function refitCheck(): Promise<void> {
  const draft = check.draft;
  if (!draft) return;
  const at = ++fitSeq;
  try {
    if (check.savedId) {
      const id = check.savedId;
      await loadImported();
      const saved = importedById(id);
      if (saved && at === fitSeq) check.fit = markRaw(saved.fit);
    } else {
      const fit = await postImportFit(draft, check.source);
      if (at === fitSeq) check.fit = markRaw(fit);
    }
  } catch {
    // The page keeps the fit it had; the next change fits it again.
  }
}

/** The check page's plan, named and on the days picked, as it's saved. */
function draftToSave(weekdays: readonly number[]): ImportDraft | null {
  if (!check.draft) return null;
  return { ...check.draft, name: draftName(check.draft.name, check.source), weekdays: [...weekdays].sort((a, b) => a - b) };
}

/** Save for later, and Use it now's first step: kept under Imported. Returns it, or what went wrong. */
export async function saveCheck(weekdays: readonly number[]): Promise<ImportedPlan | string> {
  const draft = draftToSave(weekdays);
  if (!draft || check.saving) return PLAN_BUSY;
  if (check.savedId) return importedById(check.savedId) ?? PLAN_BUSY;
  check.saving = true;
  try {
    const saved = markRaw(await postImportedPlan(draft, check.source, check.photos));
    keep(saved);
    // It's kept now: from here the page is the kept one, so a second tap can't keep it twice.
    check.savedId = saved.id;
    check.origin = "saved";
    return saved;
  } catch (error) {
    return problem(error);
  } finally {
    check.saving = false;
  }
}

/** Use it now (or Use this plan on a kept one): a new plan of its kind from today. Returns the plan's id, or what went wrong. */
export async function startImported(id: string, weekdays: number[]): Promise<{ id: string } | string> {
  if (plan.saving) return PLAN_BUSY;
  plan.saving = true;
  try {
    const before = plan.plans.length;
    const saved = markRaw(await postImportedStart(id, weekdays));
    plan.plans = withSaved(plan.plans, saved);
    plan.state = "ready";
    if (plan.plans.length < before + 1) void loadPastPlans();
    void loadImported();
    return { id: saved.id };
  } catch (error) {
    return problem(error, PLAN_OFFLINE);
  } finally {
    plan.saving = false;
  }
}

/** Undo, from Use it now's toast: the plan stops, and it stays kept under Imported. */
export async function undoImported(planId: string): Promise<string | null> {
  const error = await undoLibraryPlan(planId);
  void loadImported();
  return error;
}

/** Delete plan: it goes from Imported. Returns null, or what went wrong. */
export async function deleteImported(id: string): Promise<string | null> {
  try {
    await deleteImportedPlan(id);
  } catch (error) {
    return problem(error);
  }
  listSeq++;
  imported.plans = markRaw(imported.plans.filter((item) => item.id !== id));
  return null;
}

/** Save for later from a link: kept under Imported. Returns it, or what went wrong. */
export async function saveShared(token: string, name: string): Promise<ImportedPlan | string> {
  try {
    const saved = markRaw(await postSharedSave(token, name));
    keep(saved);
    if (shared.token === token && shared.plan) shared.plan = markRaw({ ...shared.plan, saved: saved.id });
    return saved;
  } catch (error) {
    return problem(error);
  }
}
