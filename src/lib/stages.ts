/**
 * The steps a capture reports while it runs (`stages` on GET
 * /api/executions/:id), in the order the API defines them. A step missing
 * from `stages` has not finished; the first missing one is where the capture
 * is now. A consent_flow run shares queued and page_loaded and repeats the
 * rest once per frame under `frames.<state>`.
 */
const STAGE_ORDER = ['queued', 'page_loaded', 'screenshot', 'hash', 'timestamp', 'certificate'] as const;

const NOW_AT: Record<(typeof STAGE_ORDER)[number], string> = {
  queued: 'waiting to start',
  page_loaded: 'loading the page',
  screenshot: 'taking the screenshot',
  hash: 'hashing and storing the capture',
  timestamp: 'getting the independent timestamp',
  certificate: 'issuing the certificate',
};

type Stages = Record<string, unknown> & { frames?: Record<string, Record<string, unknown>> };

/**
 * Where a running capture is, in a few words — or null when the API reported
 * no steps (an older install, or a run that has not started recording).
 */
export function describeProgress(stages: unknown): string | null {
  if (!stages || typeof stages !== 'object') return null;
  const steps = stages as Stages;
  if (Object.keys(steps).length === 0) return null;

  const frames = steps.frames && typeof steps.frames === 'object' ? Object.entries(steps.frames) : [];
  if (frames.length > 0 && 'page_loaded' in steps) {
    const shot = frames.filter(([, frame]) => frame && 'screenshot' in frame).length;
    return `page loaded; consent stages captured: ${shot} of ${frames.length}`;
  }
  const next = STAGE_ORDER.find((step) => !(step in steps));
  return next ? NOW_AT[next] : 'finishing';
}
