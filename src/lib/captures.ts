import type { CapturezeClient } from './client.ts';
import { CapturezeApiError } from './errors.ts';
import { captureStage, type CaptureStage } from './public.ts';
import type { CaptureRecord, Screenshot } from './types.ts';

/** How far back a site's own capture list is read before asking for the capture by id. */
const RECENT_WINDOW = 100;

/**
 * A capture of one site by id, however old. The site's recent captures come
 * first, since they carry everything (the diff overlay among it); a capture
 * older than that is read from `GET /api/captures/:id`, which reaches the
 * whole history. Null when the capture does not exist, belongs to another
 * site, or is a failed run with nothing to show.
 */
export async function findCapture(
  client: CapturezeClient,
  siteId: string,
  captureId: string,
): Promise<Screenshot | null> {
  const recent = await client.listScreenshots(siteId, RECENT_WINDOW);
  const hit = recent.find((shot) => shot.id === captureId);
  if (hit) return hit;

  let record: CaptureRecord;
  try {
    record = await client.getCapture(captureId);
  } catch (error) {
    // 404: no such capture — or an install that predates /api/captures.
    if (error instanceof CapturezeApiError && (error.status === 404 || error.status === 400)) return null;
    throw error;
  }
  if (record.status === 'failed' || record.site?.id !== siteId) return null;
  return screenshotFromRecord(record, siteId);
}

/**
 * The capture record in the shape the per-site list uses, so every tool keeps
 * describing a capture the same way. The detail endpoint names no diff
 * overlay, so an old capture has none here.
 */
function screenshotFromRecord(record: CaptureRecord, siteId: string): Screenshot {
  return {
    id: record.id,
    schedule_id: siteId,
    file_path: '',
    url: record.retained ? (record.links?.image_url ?? null) : null,
    diff_percent: record.comparison?.diff_percent ?? null,
    baseline_screenshot_id: record.comparison?.previous_screenshot_id ?? null,
    state: record.state,
    captured_at: record.captured_at,
  };
}

/** One row of a cross-site capture search, from an allow-list. */
export interface PublicCaptureRecord {
  capture_id: string;
  site_id: string | null;
  site_name: string | null;
  page_url: string;
  stage: CaptureStage;
  /** verified: has a certificate · captured: stored, no certificate · failed: the run failed */
  status: string;
  captured_at: string;
  /** changed · no_change · first_capture · unknown · failed */
  change: string;
  diff_percent: number | null;
  certificate_id: string | null;
  /** Whether the image is still stored. */
  image_stored: boolean;
  failure: { code: string; reason: string } | null;
}

export function toPublicCaptureRecord(record: CaptureRecord): PublicCaptureRecord {
  return {
    capture_id: record.id,
    site_id: record.site?.id ?? null,
    site_name: record.site?.name ?? null,
    page_url: record.page_url,
    stage: captureStage(record),
    status: record.status,
    captured_at: record.captured_at,
    change: record.comparison?.result ?? 'unknown',
    diff_percent: record.comparison?.diff_percent ?? null,
    certificate_id: record.certificate_id ?? null,
    image_stored: record.retained === true,
    failure: record.failure ? { code: record.failure.code, reason: record.failure.reason } : null,
  };
}
