/**
 * Shapes returned by the Captureze REST API. Only the fields the MCP surface
 * actually uses are typed; the API returns more and passes it through.
 */

export interface Schedule {
  id: string;
  name: string;
  url: string;
  cron_expression: string;
  timezone?: string | null;
  width?: number;
  height?: number;
  full_page?: boolean;
  is_active?: boolean;
  viewport_preset?: string | null;
  output_format?: string | null;
  diff_threshold?: number | null;
  geo_country?: string | null;
  geo_city?: string | null;
  capture_recipe?: string | null;
  dismiss_cookie_banners?: boolean | null;
  wait_for_selector?: string | null;
  hide_selectors?: string[] | null;
  created_at?: string;
  updated_at?: string;
  /**
   * The list endpoint (`GET /schedules`) joins the newest capture and the
   * newest run onto every row. Both are null for a site that has never been
   * captured, so `latest_screenshot: null` means "never", while a present
   * object with `diff_percent: null` means "captured once, nothing to diff".
   * The detail endpoint (`GET /schedules/:id`) returns the same shape.
   */
  latest_screenshot?: ScheduleLatestScreenshot | null;
  latest_execution?: ScheduleLatestExecution | null;
  [key: string]: unknown;
}

export interface ScheduleLatestScreenshot {
  id: string;
  file_path?: string | null;
  file_size?: number | null;
  diff_percent?: number | null;
  url?: string | null;
  thumb_url?: string | null;
  diff_url?: string | null;
  created_at?: string | null;
  /** When the page was photographed. */
  captured_at?: string | null;
  proxy_tier?: number | null;
  /** consent_flow frame: pre_consent | post_accept | post_reject; null for a single capture. */
  state?: string | null;
}

export interface ScheduleLatestExecution {
  id: string;
  status?: string | null;
  error_message?: string | null;
  created_at?: string | null;
}

export interface ScheduleInput {
  name: string;
  url: string;
  cron_expression: string;
  timezone?: string;
  width?: number;
  height?: number;
  full_page?: boolean;
  is_active?: boolean;
  viewport_preset?: string;
  output_format?: string;
  diff_threshold?: number;
  notify_on_diff?: boolean;
  notify_on_error?: boolean;
  notify_on_success?: boolean;
  geo_country?: string;
  geo_city?: string;
  wait_for_selector?: string;
  hide_selectors?: string[];
  dismiss_cookie_banners?: boolean;
  capture_recipe?: string;
  recipe_config?: Record<string, unknown>;
  /**
   * Whether the API should take its own first screenshot on creation.
   * Defaults to true server-side for the dashboard, which relies on it; every
   * caller in this server captures explicitly and so opts out.
   */
  capture_now?: boolean;
  [key: string]: unknown;
}

export interface Screenshot {
  id: string;
  schedule_id: string;
  file_path: string;
  file_size?: number | null;
  storage_url?: string | null;
  thumbnail_url?: string | null;
  diff_image_url?: string | null;
  diff_percent?: number | null;
  baseline_screenshot_id?: string | null;
  proxy_tier?: number | null;
  session_group?: string | null;
  frame_count?: number | null;
  created_at?: string;
  /** Only the list endpoint computes these aliases. */
  url?: string | null;
  thumb_url?: string | null;
  diff_url?: string | null;
  /**
   * Present on a capture response. Says whether the country the caller asked
   * for was actually the country the capture came from, measured from the
   * proxy exit rather than taken from the provider's label.
   */
  geo_verification?: GeoVerification | null;
  [key: string]: unknown;
}

export interface GeoVerification {
  /** not_requested | confirmed | mismatch | unverified | not_recorded */
  status: string;
  requested_country?: string | null;
  observed_country?: string | null;
  /** False for both a wrong country and one that could not be measured. */
  honoured?: boolean;
  detail?: string;
  requested_city?: string | null;
  observed_city?: string | null;
  /** not_requested | confirmed | not_confirmed | unverified */
  city_status?: string;
  city_honoured?: boolean;
  city_detail?: string;
}

export interface Execution {
  id: string;
  schedule_id: string;
  status: string;
  started_at?: string;
  completed_at?: string | null;
  duration_ms?: number | null;
  error_message?: string | null;
  screenshot_id?: string | null;
  /** Every capture the run stored, with its stage. */
  captures?: { capture_id: string; stage: string | null }[];
  [key: string]: unknown;
}

/** A capture that has started and not finished: 202, or 409 CAPTURE_IN_PROGRESS. */
export interface RunningExecution {
  execution_id: string;
  schedule_id?: string;
  status?: string;
  started_at?: string;
  poll_url?: string;
  code?: string;
  error?: string;
  [key: string]: unknown;
}

/** GET /api/executions/:id */
export interface ExecutionView {
  execution_id: string;
  schedule_id: string;
  status: string;
  capture_id?: string | null;
  error?: string | null;
  /** What the capture request returned; absent while running. */
  response?: { status: number; body: unknown } | null;
  /** Succeeded, but its capture has been deleted since. */
  capture_gone?: boolean;
  /** The steps the capture has finished so far (see lib/stages.ts). */
  stages?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ScreenshotComparison {
  diffPercent?: number;
  diff_percent?: number;
  [key: string]: unknown;
}

export interface DiffTrendPoint {
  id: string;
  diff_percent: number | null;
  created_at: string;
  captured_at?: string | null;
}

export interface CaptureCertificate {
  certificate_id: string;
  page_url: string;
  page_title?: string | null;
  captured_at?: string;
  http_status?: number | null;
  screenshot_sha256?: string | null;
  pdf_sha256?: string | null;
  viewport_width?: number | null;
  viewport_height?: number | null;
  device_type?: string | null;
  proxy_country?: string | null;
  proxy_city?: string | null;
  proxy_type?: string | null;
  storage_region?: string | null;
  privacy_mode?: boolean | null;
  has_pdf?: boolean;
  verify_url?: string;
  created_at?: string;
  /** RFC 3161 timestamp from an outside authority; null when the certificate has none. */
  timestamp?: CertificateTimestamp | null;
  /** 'present', 'pending' (still being obtained, moments after capture) or 'none'. */
  timestamp_status?: 'present' | 'pending' | 'none';
  [key: string]: unknown;
}

export interface CertificateTimestamp {
  standard: string;
  authority: string;
  time: string;
  serial: string;
  token_url: string;
}

export interface ConsentDetectionResponse {
  cached?: boolean;
  job_id?: string;
  status?: string;
  result?: Record<string, unknown> | null;
  [key: string]: unknown;
}

/**
 * The plan and its trial state, as GET /api/billing nests them. Kept apart
 * from BillingInfo because the endpoint returns null here for an account with
 * no subscription row, which is the only case that has no plan to name.
 */
export interface BillingSubscription {
  plan?: string;
  status?: string;
  isTrial?: boolean;
  /** Trial over, no upgrade: the account is open but capture is paused. */
  isDormant?: boolean;
  trialDaysRemaining?: number | null;
  trialQuotaPlan?: string;
  [key: string]: unknown;
}

/** A capture across all sites, as GET /api/captures and /api/captures/:id shape it. */
export interface CaptureRecord {
  /** Screenshot UUID; the certificate ID once the screenshot is gone; the run's UUID for a failed run. */
  id: string;
  status: 'verified' | 'captured' | 'failed' | string;
  certificate_id: string | null;
  /** null when the site no longer exists. */
  site: { id: string; name: string; url: string } | null;
  page_url: string;
  page_title?: string | null;
  state: string | null;
  captured_at: string;
  duration_ms?: number | null;
  comparison: { result: string; diff_percent: number | null; previous_screenshot_id?: string | null };
  failure: { code: string; reason: string } | null;
  retained: boolean;
  thumbnail_url?: string | null;
  /** Detail only. Relative paths are fetched with the same credential. */
  links?: { image_url?: string | null; certificate_pdf_url?: string | null; verify_url?: string | null };
  [key: string]: unknown;
}

export interface CaptureList {
  total: number;
  limit: number;
  offset: number;
  captures: CaptureRecord[];
}

/** POST /api/schedules/forecast: a proposed schedule. */
export interface ForecastInput {
  cron_expression: string;
  timezone?: string;
  capture_recipe?: 'single' | 'consent_flow';
  recipe_config?: { reject_selector?: string | null } | null;
  is_active?: boolean;
  capture_now?: boolean;
  /** The site being edited: its current schedule is replaced, not added to. */
  schedule_id?: string;
}

export interface UsageForecast {
  generated_at: string;
  /** False: the account has no active plan or trial, so nothing runs. */
  account_active: boolean;
  period: { kind: string; start: string; end: string };
  screenshots: {
    limit: number | null;
    used: number;
    existing_schedules: number;
    this_site: number;
    projected: number;
    over: number;
    limit_reached_at: string | null;
  };
  sites: { limit: number | null; used: number; this_site: number };
  this_site: {
    stages_per_run: number;
    runs_per_month: number;
    screenshots_per_month: number;
    capture_now: boolean;
    next_runs: string[];
  };
  [key: string]: unknown;
}

export interface CaptureListFilters {
  siteId?: string;
  status?: 'all' | 'changed' | 'attention' | 'failed';
  /** Substring of the page URL or a certificate ID, any case. */
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface BillingInfo {
  hasSubscription?: boolean;
  subscription?: BillingSubscription | null;
  limits?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  features?: unknown[];
  [key: string]: unknown;
}
