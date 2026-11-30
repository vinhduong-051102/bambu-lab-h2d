import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { PrinterStateStore } from '../src/domain/PrinterStateStore';
import { CapabilityRegistry } from '../src/domain/capabilities/CapabilityRegistry';
import { PrinterCommandService } from '../src/domain/commands/PrinterCommandService';
import { PrinterService } from '../src/domain/PrinterService';
import { PrintJournal, type PrintRecord, type PrintSetup } from '../src/domain/prints/PrintJournal';
import { describeLessons, modelKey } from '../src/domain/prints/printLessons';
import { AiSessionStore } from '../src/domain/studio/aiSessions';
import type { StudioRequest } from '../src/domain/studio/aiOptimize';
import type { TimelapseReview } from '../src/domain/timelapse/TimelapseReviewer';
import { setAiPrintHistory, setAiProposalSource, setAiSessionStore } from '../src/api/routes/studio';
import { createTestApp } from './helpers/testApp';

const object = (name: string, size: [number, number, number], settings?: Record<string, string>) => ({
  name,
  instances: 1,
  size_mm: size,
  volume_mm3: 1000,
  surface_area_mm2: 1000,
  base_area_mm2: 100,
  overhang_area_mm2: 0,
  triangles: 100,
  ...(settings ? { settings } : {}),
});

const petg = (settings: Record<string, string> = {}) => ({ preset: 'Bambu PETG Basic @BBL H2D', type: 'PETG', used: true, settings: { fan_max_speed: '10', ...settings } });

const request: StudioRequest = {
  version: 2,
  goal: 'balanced',
  printer_preset: 'Bambu Lab H2D 0.4 nozzle',
  process_preset: '0.20mm Standard @BBL H2D',
  nozzle_diameters: [0.4, 0.4],
  filaments: [petg(), { preset: 'Bambu PLA Basic @BBL H2D', type: 'PLA', used: false }],
  settings: { wall_loops: '2', top_shell_layers: '5', outer_wall_speed: '200,200', brim_type: 'auto_brim' },
  objects: [object('Bracket_fixed(1).stl', [40, 20, 120])],
};

let n = 0;
/** A print that ended, newest last when made in order */
function print(setup: Partial<PrintSetup>, extra: Partial<PrintRecord> = {}): PrintRecord {
  n += 1;
  return {
    id: `20261020-1000${String(n).padStart(2, '0')}-abcdef`,
    job_name: `Job ${n}`,
    started_at: `2026-10-${String(10 + n).padStart(2, '0')}T10:00:00.000Z`,
    ended_at: null,
    status: 'finished',
    setup: {
      version: 2,
      printer_preset: request.printer_preset,
      process_preset: request.process_preset,
      nozzle_diameters: [0.4, 0.4],
      filaments: [petg()],
      settings: { wall_loops: '2', top_shell_layers: '5', outer_wall_speed: '200,200', brim_type: 'auto_brim' },
      objects: [object('Other.stl', [10, 10, 10])],
      job_name: `Job ${n}`,
      ai_session_id: null,
      received_at: '2026-10-10T10:00:00.000Z',
      ...setup,
    },
    photos: [],
    feedback: null,
    ...extra,
  };
}

const good = { feedback: { outcome: 'success' as const, issues: [], note: '', at: '2026-10-20T00:00:00.000Z' } };
const warped = { feedback: { outcome: 'failed' as const, issues: ['warping' as const], note: 'Bong góc', at: '2026-10-20T00:00:00.000Z' } };
const withSettings = (s: Record<string, string>) => ({ wall_loops: '2', top_shell_layers: '5', outer_wall_speed: '200,200', brim_type: 'auto_brim', ...s });

/** Newest first, as the journal lists them */
const newestFirst = (...prints: PrintRecord[]) => [...prints].reverse();

describe('print lessons: settings that printed well', () => {
  it('offers the value most good prints of the same preset, material and nozzle used, where it differs from now', () => {
    const lines = describeLessons(
      request,
      newestFirst(
        print({ settings: withSettings({ wall_loops: '3' }) }, good),
        print({ settings: withSettings({ wall_loops: '3' }), filaments: [petg({ fan_max_speed: '30' })] }, good),
        print({ settings: withSettings({ wall_loops: '4' }), filaments: [petg({ fan_max_speed: '30' })] }, good),
        // Not alike: other preset, other material, other nozzle; and one nobody judged
        print({ process_preset: '0.16mm Fine @BBL H2D', settings: withSettings({ top_shell_layers: '9' }) }, good),
        print({ filaments: [{ ...petg(), type: 'PLA' }], settings: withSettings({ top_shell_layers: '9' }) }, good),
        print({ nozzle_diameters: [0.6, 0.6], settings: withSettings({ top_shell_layers: '9' }) }, good),
        print({ settings: withSettings({ top_shell_layers: '9' }) })
      ),
      []
    ).join('\n');
    expect(lines).toContain('Setting đã in tốt trên máy này');
    expect(lines).toContain('- wall_loops (Số vòng tường): hiện tại 2 → đã in tốt với 3 (2/3 bản in tốt, gần nhất "Job 2"');
    expect(lines).toContain('bản in tốt khác dùng 4');
    expect(lines).toContain('- fan_max_speed (filament #1): hiện tại 10 → đã in tốt với 30 (2/3 bản in tốt');
    expect(lines).not.toContain('top_shell_layers');
    // Equal to now, whatever form: no line
    expect(lines).not.toContain('outer_wall_speed');
  });

  it('says nothing when the good prints disagree, and names the reported failures that used a value', () => {
    const lines = describeLessons(
      request,
      newestFirst(
        print({ settings: withSettings({ wall_loops: '3', brim_type: 'no_brim' }) }, good),
        print({ settings: withSettings({ wall_loops: '4', brim_type: 'no_brim' }) }, good),
        print({ settings: withSettings({ wall_loops: '5', brim_type: 'no_brim' }) }, warped),
        // Stopped, says only the printer: cancelled as often as failed
        print({ settings: withSettings({ brim_type: 'no_brim' }) }, { status: 'failed' })
      ),
      []
    ).join('\n');
    expect(lines).not.toContain('wall_loops');
    expect(lines).toContain('- brim_type (Kiểu brim): hiện tại auto_brim → đã in tốt với no_brim (2/2 bản in tốt');
    expect(lines).toContain('cũng dùng ở 1 bản in có lỗi ("Job');
    expect(lines).toContain('người dùng báo: Hỏng, phải in lại; lỗi: Cong vênh, bong khỏi bàn');
  });

  it("reads the objects' own values when one plate printed with them, and a timelapse review as the outcome", () => {
    const reviewed = print({ objects: [object('A.stl', [10, 10, 10], { wall_loops: '3' }), object('B.stl', [10, 10, 10], { wall_loops: '3' })] });
    const review = { print_id: reviewed.id, outcome_guess: 'success', issues: [], summary: 'Tốt.' } as unknown as TimelapseReview;
    const lines = describeLessons(request, [reviewed], [review]).join('\n');
    expect(lines).toContain('- wall_loops (Số vòng tường): hiện tại 2 → đã in tốt với 3 (1/1 bản in tốt');
  });
});

describe('print lessons: the same model printed before', () => {
  it('knows a model by its name without copies and repairs, and its size whichever way it lies', () => {
    expect(modelKey('Plate03_Den_Can_Op_fixed(1).stl')).toBe('plate03_den_can_op');
    expect(modelKey('Bracket (2).STL')).toBe('bracket');
    expect(modelKey('upper_arm_a')).toBe('upper_arm_a');

    const lines = describeLessons(
      request,
      newestFirst(
        print({ objects: [object('Bracket.stl', [20, 120, 40], { brim_type: 'outer_only' })], settings: withSettings({ wall_loops: '3' }) }, warped),
        // Same name, another size: another model
        print({ objects: [object('Bracket.stl', [80, 20, 120])] }, good),
        print({ objects: [object('Bracket.stl', [40, 20, 120])] }, { status: 'finished' })
      ),
      []
    ).join('\n');
    expect(lines).toContain('Model này đã in trước đây trên máy này (cùng tên và kích thước), mới nhất trước:');
    expect(lines).toMatch(/- "Job \d+" \(2026-10-\d+\), filament Bambu PETG Basic @BBL H2D \(PETG\): #1 Bracket_fixed\(1\)\.stl/);
    expect(lines).toContain('Kết quả: người dùng báo: Hỏng, phải in lại; lỗi: Cong vênh, bong khỏi bàn');
    expect(lines).toContain('Ghi chú của người dùng: "Bong góc"');
    expect(lines).toContain('Setting khi in khác hiện tại: wall_loops (Số vòng tường) 3 (hiện tại 2); brim_type (Kiểu brim) outer_only (hiện tại auto_brim)');
    expect(lines).toContain('Kết quả: máy báo in xong, chưa ai đánh giá chất lượng');
    expect(lines).toContain('Setting khi in khác hiện tại: không có, in với đúng giá trị hiện tại');
    expect(lines.match(/^- "Job/gm)).toHaveLength(2);
  });

  it('leaves the sections out when the history says nothing about the plate', () => {
    expect(describeLessons(request, [print({}, good)], [])).toEqual([]);
    expect(describeLessons(request, [print({ objects: [object('Bracket.stl', [40, 20, 120])] }, { status: 'printing' })], [])).toEqual([]);
  });
});

describe('print lessons through the API', () => {
  let dirs: string[];
  let journal: PrintJournal;
  let sessions: AiSessionStore;

  beforeEach(() => {
    dirs = ['prints', 'reviews', 'sessions'].map((d) => mkdtempSync(path.join(os.tmpdir(), `lessons-${d}-`)));
    journal = new PrintJournal(dirs[0]);
    sessions = new AiSessionStore(dirs[2]);
    setAiPrintHistory({ journal, reviewsDir: dirs[1] });
    setAiSessionStore(sessions);
  });

  afterEach(() => {
    setAiPrintHistory(null);
    setAiSessionStore(null);
    setAiProposalSource(null);
    dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
  });

  const app = () => {
    const stateStore = new PrinterStateStore('TEST_SERIAL_LESSONS');
    const capabilityRegistry = new CapabilityRegistry();
    const mqtt = { publishRequest: async () => true };
    const commandService = new PrinterCommandService(capabilityRegistry, stateStore, mqtt as any);
    return { stateStore, app: createTestApp(new PrinterService({ serial: 'TEST_SERIAL_LESSONS', stateStore, capabilityRegistry, commandService, mqttClient: mqtt as any })) };
  };

  it('puts what the print history teaches into the prompt', async () => {
    const earlier = print({ objects: [object('Bracket.stl', [40, 20, 120])], settings: withSettings({ wall_loops: '3' }) }, good);
    const created = await journal.create(earlier.job_name, new Date('2026-10-20T10:00:00.000Z'), earlier.setup);
    await journal.update(created.id, (r) => {
      r.status = 'finished';
      r.feedback = good.feedback;
    });
    const { app: server, stateStore } = app();
    try {
      const res = await server.inject({ method: 'POST', url: '/api/studio/ai-optimize/prompt', payload: request });
      expect(res.statusCode).toBe(200);
      expect(res.json().user).toContain('- wall_loops (Số vòng tường): hiện tại 2 → đã in tốt với 3');
      expect(res.json().user).toContain('Model này đã in trước đây');
      expect(res.json().system).toContain('Phần "Setting đã in tốt trên máy này"');
    } finally {
      stateStore.destroy();
      server.close();
    }
  });

  it("copies Studio's print report to the newest print made with the proposal", async () => {
    const session = await sessions.create(request, { summary: '', changes: [], rejected: [] }, null);
    const older = await journal.create('Job A', null, { ...print({}).setup!, ai_session_id: session.id }, new Date('2026-10-20T10:00:00.000Z'));
    const newer = await journal.create('Job B', null, { ...print({}).setup!, ai_session_id: session.id }, new Date('2026-10-20T11:00:00.000Z'));
    const { app: server, stateStore } = app();
    try {
      const res = await server.inject({
        method: 'POST',
        url: `/api/studio/ai-sessions/${session.id}/feedback`,
        payload: { outcome: 'failed', issues: ['warping'], note: 'Bong' },
      });
      expect(res.statusCode).toBe(200);
      expect((await journal.get(newer.id))?.feedback).toMatchObject({ outcome: 'failed', issues: ['warping'], note: 'Bong' });
      expect((await journal.get(older.id))?.feedback).toBeNull();
    } finally {
      stateStore.destroy();
      server.close();
    }
  });
});
