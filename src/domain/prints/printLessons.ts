import { AI_SETTINGS, OBJECT_SETTING_KEYS, workingObjects, type StudioRequest } from '../studio/aiOptimize';
import { describeDefect, PRINT_ISSUE_LABELS, PRINT_OUTCOME_LABELS, type PrintDefect } from '../studio/aiSessions';
import type { TimelapseReview } from '../timelapse/TimelapseReviewer';
import type { PrintRecord, PrintSetup } from './PrintJournal';

/**
 * What "AI tối ưu" learns from the print history, read from the prints themselves (the settings Studio sent with
 * each, and how it came out) rather than from the AI's earlier proposals:
 * - the settings earlier prints of the same preset, material and nozzle came out well with ("đã in tốt"), as the
 *   starting point, so the AI stops working the same changes out again from Bambu's preset on every plate;
 * - the earlier prints of the same models (by name and size), the strongest evidence there is.
 * How a print came out is the user's report, else Claude's review of its timelapse, else what the printer said.
 */

type Outcome = keyof typeof PRINT_OUTCOME_LABELS;
type Issue = keyof typeof PRINT_ISSUE_LABELS;

/** How a print came out and who says so */
export interface PrintEvidence {
  print: PrintRecord;
  /** null: the printer finished it and nobody judged it */
  outcome: Outcome | null;
  source: 'user' | 'review' | 'printer';
  issues: Issue[];
  review: TimelapseReview | null;
}

/** `reviews`: Claude's timelapse reviews by print id, chosen for later prints or not */
export function evidenceOf(print: PrintRecord, reviews: Map<string, TimelapseReview>): PrintEvidence {
  const review = print.video_review ?? reviews.get(print.id) ?? null;
  if (print.feedback) return { print, outcome: print.feedback.outcome, source: 'user', issues: print.feedback.issues, review };
  if (review) return { print, outcome: review.outcome_guess, source: 'review', issues: review.issues, review };
  return { print, outcome: print.status === 'failed' ? 'failed' : null, source: 'printer', issues: [], review };
}

// Filament settings worth carrying over: how hot and how cooled the material prints on this printer
const FILAMENT_KEYS = [
  'nozzle_temperature', 'nozzle_temperature_initial_layer', 'hot_plate_temp', 'hot_plate_temp_initial_layer',
  'textured_plate_temp', 'textured_plate_temp_initial_layer', 'fan_min_speed', 'fan_max_speed', 'overhang_fan_speed',
  'close_fan_the_first_x_layers', 'slow_down_layer_time', 'filament_flow_ratio', 'filament_max_volumetric_speed',
];
const PROCESS_KEYS = [...new Set<string>([...Object.keys(AI_SETTINGS), ...OBJECT_SETTING_KEYS])];

/** Prints looked at, and how many of a model's earlier prints the prompt shows */
const PRINT_SCAN = 300;
const SAME_MODEL_PRINTS = 6;
const NAMES_PER_PRINT = 5;
/** Prints with a problem named beside a setting that printed well */
const BAD_SHOWN = 2;
const NOTE_LIMIT = 200;

/** "0.20" and "0.2", "200,200,200" and "200" alike; per-variant speeds by their first variant, as the AI gives them */
function canonical(key: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const parts = value.split(',').map((p) => {
    const t = p.trim();
    const n = Number(t.replace(/%$/, ''));
    return t !== '' && Number.isFinite(n) ? `${n}${t.endsWith('%') ? '%' : ''}` : t;
  });
  if ((AI_SETTINGS as Record<string, { kind: string }>)[key]?.kind === 'floats') return parts[0];
  return parts.every((p) => p === parts[0]) ? parts[0] : parts.join(',');
}

type Filament = StudioRequest['filaments'][number];
const usedFilaments = (filaments: Filament[]) => filaments.filter((f) => f.used !== false);
const materialOf = (f: Filament) => (f.type ?? f.preset).trim().toUpperCase();
/** The materials the plate prints with, as one key ("PETG", "PETG+PLA") */
const materials = (filaments: Filament[]) => [...new Set(usedFilaments(filaments).map(materialOf))].sort().join('+');
/** The filament (1-based) printing most of the plate: the first one used */
function mainFilament(filaments: Filament[]): { n: number; filament: Filament } | null {
  const i = filaments.findIndex((f) => f.used !== false);
  return i < 0 ? null : { n: i + 1, filament: filaments[i] };
}

const sameNozzles = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/** The objects a print printed: those of the plate Studio sent, or all */
function printedObjects(setup: PrintSetup): PrintSetup['objects'] {
  const plate = setup.current_plate;
  return plate && setup.objects.some((o) => o.plate) ? setup.objects.filter((o) => o.plate === plate) : setup.objects;
}

/**
 * The value a process setting printed with: the objects' own value when every printed object has the same one
 * ("AI tối ưu" for one plate sets its changes on the objects), the preset's when none has its own, else unknown
 */
function printedValue(setup: PrintSetup, key: string): string | undefined {
  const own = printedObjects(setup).map((o) => canonical(key, o.settings?.[key]));
  if (own.length && own.every((v) => v !== undefined && v === own[0])) return own[0];
  if (own.some((v) => v !== undefined)) return undefined;
  return canonical(key, setup.settings[key]);
}

/** The value an object printed with: its own when it has one, else the preset's */
const objectValue = (setup: PrintSetup, object: PrintSetup['objects'][number], key: string) =>
  canonical(key, object.settings?.[key] ?? setup.settings[key]);

const day = (p: PrintRecord) => (p.started_at ?? p.ended_at ?? p.id.replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3')).slice(0, 10);
const printName = (p: PrintRecord) => `"${p.job_name}" (${day(p)})`;
const label = (key: string) => (AI_SETTINGS as Record<string, { label: string }>)[key]?.label;
const named = (key: string) => (label(key) ? `${key} (${label(key)})` : key);

function outcomeText(e: PrintEvidence): string {
  if (e.outcome === null) return 'máy báo in xong, chưa ai đánh giá chất lượng';
  const by = e.source === 'user' ? 'người dùng báo' : e.source === 'review' ? 'Claude xem timelapse đoán' : 'máy báo dừng giữa chừng (hỏng hoặc bị huỷ)';
  const issues = e.issues.map((i) => PRINT_ISSUE_LABELS[i]);
  return `${e.source === 'printer' ? by : `${by}: ${PRINT_OUTCOME_LABELS[e.outcome]}`}${issues.length ? `; lỗi: ${issues.join(', ')}` : ''}`;
}

interface Comparable {
  evidence: PrintEvidence;
  setup: PrintSetup;
}

/** The setting keys compared, each with how to read it from the request and from a print */
interface KeyRead {
  key: string;
  /** How the prompt names it, with the filament it belongs to */
  shown: string;
  current: string | undefined;
  printed: (setup: PrintSetup) => string | undefined;
}

function keyReads(request: StudioRequest): KeyRead[] {
  const reads: KeyRead[] = PROCESS_KEYS.map((key) => ({
    key,
    shown: named(key),
    current: canonical(key, request.settings[key]),
    printed: (setup) => printedValue(setup, key),
  }));
  const main = mainFilament(request.filaments);
  if (main?.filament.settings) {
    const material = materialOf(main.filament);
    for (const key of FILAMENT_KEYS) {
      reads.push({
        key,
        shown: `${key} (filament #${main.n})`,
        current: canonical(key, main.filament.settings[key]),
        printed: (setup) => {
          const theirs = mainFilament(setup.filaments)?.filament;
          return theirs && materialOf(theirs) === material ? canonical(key, theirs.settings?.[key]) : undefined;
        },
      });
    }
  }
  return reads.filter((r) => r.current !== undefined);
}

/**
 * "Setting đã in tốt": for each setting, the value the newest good print of the same process preset, material and
 * nozzles used, where it differs from the current value; with how many good prints agree, and the prints with a
 * problem that used it too.
 */
export function verifiedSettings(request: StudioRequest, evidence: PrintEvidence[]): string[] {
  const material = materials(request.filaments);
  const alike: Comparable[] = evidence
    .filter(
      (e) =>
        e.print.setup &&
        e.print.setup.process_preset === request.process_preset &&
        sameNozzles(e.print.setup.nozzle_diameters, request.nozzle_diameters) &&
        materials(e.print.setup.filaments) === material
    )
    .map((e) => ({ evidence: e, setup: e.print.setup! }));
  const good = alike.filter((c) => c.evidence.outcome === 'success');
  if (good.length === 0) return [];
  // A print the printer alone says stopped was as often cancelled by hand: no lesson about its settings
  const bad = alike.filter((c) => c.evidence.source !== 'printer' && (c.evidence.outcome === 'failed' || c.evidence.outcome === 'usable'));

  const lines: string[] = [];
  for (const read of keyReads(request)) {
    const values = good.map((c) => ({ c, value: read.printed(c.setup) })).filter((v) => v.value !== undefined);
    if (values.length === 0) continue;
    // The value most good prints used, the newest on a tie; none when no value has most of them
    const counts = new Map<string, number>();
    for (const v of values) counts.set(v.value!, (counts.get(v.value!) ?? 0) + 1);
    const value = values.map((v) => v.value!).find((v) => counts.get(v) === Math.max(...counts.values()))!;
    const agree = values.filter((v) => v.value === value);
    if (value === read.current || agree.length * 2 <= values.length) continue;
    const others = [...counts.keys()].filter((v) => v !== value);
    const failed = bad.filter((c) => read.printed(c.setup) === value);
    lines.push(
      `- ${read.shown}: hiện tại ${read.current} → đã in tốt với ${value} (${agree.length}/${values.length} bản in tốt, gần nhất ${printName(agree[0].c.evidence.print)})` +
        (others.length ? `; bản in tốt khác dùng ${others.join(', ')}` : '') +
        (failed.length
          ? `; cũng dùng ở ${failed.length} bản in có lỗi (${failed.slice(0, BAD_SHOWN).map((c) => `${printName(c.evidence.print)}: ${outcomeText(c.evidence)}`).join(' | ')}${failed.length > BAD_SHOWN ? ' | …' : ''})`
          : '')
    );
  }
  if (lines.length === 0) return [];
  return [
    '',
    `Setting đã in tốt trên máy này (các bản in thành công gần đây cùng preset ${request.process_preset}, vật liệu ${material || 'không rõ'}, đầu phun ${request.nozzle_diameters.join('/')} mm), chỉ những setting khác giá trị hiện tại:`,
    ...lines,
  ];
}

/** A model's name without what copies and repairs add: "Plate03_Den_Can_Op_fixed(1).stl" → "plate03_den_can_op" */
export function modelKey(name: string): string {
  let key = name.trim().toLowerCase().replace(/\.(stl|3mf|obj|step|stp)$/, '');
  for (;;) {
    const next = key.replace(/\s*\(\d+\)$/, '').replace(/[\s_-]+(fixed|repaired|copy|\d+)$/, '').trim();
    if (next === key) return key;
    key = next;
  }
}

/** Same size within 5 % (or 1 mm), whichever way it lies */
function sameSize(a: [number, number, number], b: [number, number, number]): boolean {
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.every((n, i) => Math.abs(n - sb[i]) <= Math.max(1, 0.05 * Math.max(n, sb[i])));
}

/** "Model này đã in trước đây": the earlier prints of this plate's models, newest first, with what they printed with */
export function sameModelPrints(request: StudioRequest, evidence: PrintEvidence[]): string[] {
  const objects = workingObjects(request).map((n) => ({ n, object: request.objects[n - 1], key: modelKey(request.objects[n - 1].name) }));
  const reads = keyReads(request);
  const main = mainFilament(request.filaments);
  const lines: string[] = [];
  let shown = 0;
  for (const e of evidence) {
    if (shown >= SAME_MODEL_PRINTS) break;
    const setup = e.print.setup;
    if (!setup || !sameNozzles(setup.nozzle_diameters, request.nozzle_diameters)) continue;
    const matches = objects.flatMap(({ n, object, key }) => {
      const theirs = printedObjects(setup).find((o) => modelKey(o.name) === key && sameSize(o.size_mm, object.size_mm));
      return theirs ? [{ n, object, theirs }] : [];
    });
    if (matches.length === 0) continue;
    shown += 1;

    const theirMain = mainFilament(setup.filaments)?.filament;
    const names = matches.slice(0, NAMES_PER_PRINT).map((m) => `#${m.n} ${m.object.name}`).join(', ');
    lines.push(
      `- ${printName(e.print)}, filament ${theirMain ? `${theirMain.preset}${theirMain.type ? ` (${theirMain.type})` : ''}` : 'không rõ'}: ` +
        `${names}${matches.length > NAMES_PER_PRINT ? ` và ${matches.length - NAMES_PER_PRINT} vật thể khác` : ''}`
    );
    lines.push(`   Kết quả: ${outcomeText(e)}`);
    const keys = new Set(matches.map((m) => modelKey(m.theirs.name)));
    const defects = (e.print.feedback?.defects ?? []).filter((d: PrintDefect) => !d.object || keys.has(modelKey(d.object)));
    if (defects.length) lines.push(...defects.map((d) => `   - ${describeDefect(d)}`));
    const note = e.print.feedback?.note.trim();
    if (note) lines.push(`   Ghi chú của người dùng: ${JSON.stringify(note.length > NOTE_LIMIT ? `${note.slice(0, NOTE_LIMIT)}…` : note)}`);
    if (e.review && e.source !== 'review') lines.push(`   Claude xem timelapse: ${JSON.stringify(e.review.summary.slice(0, NOTE_LIMIT))}`);
    else if (e.review) lines.push(`   Nhận xét timelapse: ${JSON.stringify(e.review.summary.slice(0, NOTE_LIMIT))}`);

    // What it printed with, where that differs from now: per object for the settings an object keeps
    const first = matches[0].theirs;
    const differs = reads.flatMap((read) => {
      const filament = read.shown.includes('(filament #');
      if (filament && (!theirMain || !main || materialOf(theirMain) !== materialOf(main.filament))) return [];
      const then = filament ? read.printed(setup) : objectValue(setup, first, read.key);
      return then !== undefined && then !== read.current ? [`${read.shown} ${then} (hiện tại ${read.current})`] : [];
    });
    lines.push(`   Setting khi in khác hiện tại${matches.length > 1 ? ` (theo ${first.name})` : ''}: ${differs.join('; ') || 'không có, in với đúng giá trị hiện tại'}`);
  }
  if (lines.length === 0) return [];
  return ['', 'Model này đã in trước đây trên máy này (cùng tên và kích thước), mới nhất trước:', ...lines];
}

/** The prompt's sections on the print history; empty when it has nothing to say about this plate */
export function describeLessons(request: StudioRequest, prints: PrintRecord[], reviews: TimelapseReview[]): string[] {
  const byPrint = new Map(reviews.filter((r) => r.print_id).map((r) => [r.print_id!, r]));
  const evidence = prints
    .slice(0, PRINT_SCAN)
    // A print that ended unseen counts only when someone judged it
    .filter((p) => p.status !== 'printing' && (p.status !== 'unknown' || p.feedback || p.video_review || byPrint.has(p.id)))
    .map((p) => evidenceOf(p, byPrint));
  return [...verifiedSettings(request, evidence), ...sameModelPrints(request, evidence)];
}
