import { FetchTimeoutError, fetchWithTimeout } from "./fetchWithTimeout";

/**
 * Email Service for Dashboard - Uses Cloudflare Worker send_email binding
 * Replaces Resend for all email sending
 *
 * All emails are sent via the rental-contracts-worker at workers.mariohans.cl
 * which uses Cloudflare's native send_email binding
 */

interface EmailResult {
  success: boolean;
  message: string;
  emailId?: string;
  error?: string;
}

interface EmailPayload {
  to: string;
  subject: string;
  html?: string;
  attachments?: Array<{
    filename: string;
    content: string; // base64
  }>;
  metadata?: Record<string, string>;
}

const DEFAULT_WORKER_URL = "https://workers.mariohans.cl";

/**
 * H-4: upper bound for one send. Every caller runs inside a request (status change, order
 * creation, PDF generation); a worker that never answers must not hold that request open.
 */
export const EMAIL_SEND_TIMEOUT_MS = 10_000;

export function getEmailWorkerUrl(): string {
  const rawUrl =
    import.meta.env.EMAIL_WORKER_URL ||
    import.meta.env.PUBLIC_CLOUDFLARE_WORKER_URL ||
    DEFAULT_WORKER_URL;
  const parsed = new URL(rawUrl);
  const isLocalhost =
    parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(import.meta.env.DEV && isLocalhost)) {
    throw new Error("Invalid EMAIL_WORKER_URL protocol");
  }
  return parsed.origin;
}

/** R-09a: whether the worker's shared secret is configured; without it nothing is sent. */
export function isEmailWorkerAuthConfigured(): boolean {
  return Boolean(import.meta.env.EMAIL_WORKER_SHARED_SECRET);
}

export function createEmailWorkerHeaders(
  requestId = crypto.randomUUID(),
): HeadersInit {
  const secret = import.meta.env.EMAIL_WORKER_SHARED_SECRET;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Request-ID": requestId,
  };

  if (secret) {
    headers.Authorization = `Bearer ${secret}`;
  }

  return headers;
}

/**
 * Auth header for the worker's file routes (multipart). Server-side only: the secret must never
 * reach the browser. No Content-Type here so fetch can set the multipart boundary itself.
 */
export function createWorkerAuthHeaders(): Record<string, string> {
  const secret = import.meta.env.EMAIL_WORKER_SHARED_SECRET;
  return secret ? { Authorization: `Bearer ${secret}` } : {};
}

/**
 * Send email via Cloudflare Worker
 * All emails flow through the rental-contracts-worker using send_email binding
 */
export async function sendEmailViaWorker(
  to: string,
  subject: string,
  html?: string,
  attachments?: EmailPayload["attachments"],
  requestId = crypto.randomUUID(),
  metadata?: Record<string, unknown>,
): Promise<EmailResult> {
  // R-09a: fail closed. An unauthenticated request to the shared worker (it also serves
  // production) is what the staged auth rollout removes; without the secret, no request.
  if (!isEmailWorkerAuthConfigured()) {
    console.error(
      "[Email] Correo no enviado: falta EMAIL_WORKER_SHARED_SECRET",
      {
        requestId,
        failureClass: "email_worker_not_configured",
      },
    );
    return {
      success: false,
      message:
        "Email worker not configured: EMAIL_WORKER_SHARED_SECRET is missing",
      error: "email_worker_not_configured",
    };
  }

  try {
    const payload: EmailPayload = {
      to,
      subject,
    };

    if (html) {
      payload.html = html;
    }

    if (attachments && attachments.length > 0) {
      payload.attachments = attachments;
    }

    if (metadata) {
      payload.metadata = Object.fromEntries(
        Object.entries(metadata)
          .filter(([, value]) => value !== undefined && value !== null)
          .map(([key, value]) => [key, String(value)]),
      );
    }

    const response = await fetchWithTimeout(
      `${getEmailWorkerUrl()}/send-email`,
      {
        method: "POST",
        headers: createEmailWorkerHeaders(requestId),
        body: JSON.stringify(payload),
      },
      EMAIL_SEND_TIMEOUT_MS,
    );

    if (!response.ok) {
      console.error("❌ Worker email error:", {
        requestId,
        failureClass: "worker_delivery_failed",
        status: response.status,
      });
      return {
        success: false,
        message: "Failed to send email via worker",
        error: `worker_status_${response.status}`,
      };
    }

    const result = await response.json();
    return {
      success: true,
      message: result.message || "Email sent successfully",
      emailId: result.emailId,
    };
  } catch (error) {
    const timedOut = error instanceof FetchTimeoutError;
    console.error("💥 Error sending email via worker:", {
      requestId,
      failureClass: timedOut ? "worker_timeout" : "worker_delivery_exception",
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return {
      success: false,
      message: timedOut
        ? "Email worker did not answer in time"
        : "Error sending email",
      error: timedOut ? "worker_timeout" : "worker_delivery_exception",
    };
  }
}

/**
 * Validate email configuration - check if worker is reachable
 */
export async function validateEmailConfig(): Promise<{
  isConfigured: boolean;
  workerReachable: boolean;
  authenticatedDeliveryReady: boolean;
  message: string;
  details?: unknown;
}> {
  try {
    const hasSharedSecret = !!import.meta.env.EMAIL_WORKER_SHARED_SECRET;
    const response = await fetch(`${getEmailWorkerUrl()}/health`, {
      method: "GET",
    });

    if (response.ok) {
      return {
        isConfigured: hasSharedSecret,
        workerReachable: true,
        authenticatedDeliveryReady: hasSharedSecret,
        message: hasSharedSecret
          ? "Email worker is reachable and authenticated delivery is configured"
          : "Email worker is reachable, but authenticated delivery is waiting for EMAIL_WORKER_SHARED_SECRET",
      };
    }

    return {
      isConfigured: false,
      workerReachable: false,
      authenticatedDeliveryReady: false,
      message: `Email service returned status ${response.status}`,
    };
  } catch (error) {
    return {
      isConfigured: false,
      workerReachable: false,
      authenticatedDeliveryReady: false,
      message: "Email service is not available",
      details: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

// Export types
export type { EmailResult, EmailPayload };
