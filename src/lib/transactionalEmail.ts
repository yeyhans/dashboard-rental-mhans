/**
 * The eight transactional emails of the rental (R-09b).
 *
 * Content and layout: `CONSOLIDADO WEB YEYSON/correos/Correo *.html`, ported verbatim to
 * `src/templates/emails/transactional/<key>.html` with the sample data replaced by the variables
 * of the handoff §6 (`MarioHans_OS_Rental_Email_Flow_Developer_Handoff_v1.0.html`):
 * `{{nombre_cliente}}`, `{{usuario}}`, `{{numero_pedido}}`, `{{link_pdf}}`,
 * `{{detalle_modificaciones}}`, plus three of ours: `{{logo_url}}` (Gmail does not render the
 * designs' base64 logo), `{{whatsapp_url}}` and `{{site_url}}`.
 *
 * Pure: every value is HTML-escaped, a link must be http(s), and the subject is the design's
 * `<title>` ("Mario Hans FotoRental · …"). Sending is `transactionalEmailService`'s job.
 */

const TEMPLATES = import.meta.glob("../templates/emails/transactional/*.html", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const TRANSACTIONAL_EMAIL_KEYS = [
  "registro",
  "contrato",
  "solicitud-recibida",
  "equipos-disponibles",
  "pedido-actualizado",
  "equipos-no-disponibles",
  "equipos-entregados",
  "pedido-completado",
] as const;

export type TransactionalEmailKey = (typeof TRANSACTIONAL_EMAIL_KEYS)[number];

export interface TransactionalEmailData {
  nombre_cliente?: string | null;
  usuario?: string | null;
  numero_pedido?: string | number | null;
  link_pdf?: string | null;
  detalle_modificaciones?: string | null;
  logo_url?: string | null;
  whatsapp_url?: string | null;
  site_url?: string | null;
  /**
   * R-09e: Registro only — the "Crear mi contraseña" recovery link for an account an admin
   * created. Absent, the template's optional block is dropped (self-registration).
   */
  link_crear_contrasena?: string | null;
}

/** The business WhatsApp (verified 2026-09-30); the designs carry a 56900000000 placeholder. */
export const BUSINESS_WHATSAPP_URL = "https://wa.me/56990818976";

const DEFAULT_SITE_URL = "https://rental.mariohans.cl";
const DEFAULT_DASHBOARD_URL = "https://dashboard.mariohans.cl";

/** The two designs with a dark (#0A0A0A) header carry the light-coloured mark. */
const DARK_HEADER: ReadonlySet<TransactionalEmailKey> = new Set([
  "registro",
  "contrato",
]);

/** Keys whose `{{...}}` holds a URL: validated as http(s) before it is escaped. */
const URL_KEYS = new Set([
  "link_pdf",
  "logo_url",
  "whatsapp_url",
  "site_url",
  "link_crear_contrasena",
]);

/**
 * Optional template blocks, `<!--{{#name}}-->…<!--{{/name}}-->`: kept when `name` has a value,
 * removed whole otherwise. HTML comments so the raw design still opens cleanly in a browser.
 */
const OPTIONAL_BLOCK = /<!--\{\{#(\w+)\}\}-->([\s\S]*?)<!--\{\{\/\1\}\}-->/g;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString().replace(/\/$/, "")
      : "#";
  } catch {
    return "#";
  }
}

function httpsOrigin(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : fallback;
  } catch {
    return fallback;
  }
}

function templateFor(key: TransactionalEmailKey): string {
  const entry = Object.entries(TEMPLATES).find(([path]) =>
    path.endsWith(`/transactional/${key}.html`),
  );
  if (
    !entry ||
    !(TRANSACTIONAL_EMAIL_KEYS as readonly string[]).includes(key)
  ) {
    throw new Error(`Plantilla de correo desconocida: ${key}`);
  }
  return entry[1];
}

/**
 * Defaults resolved from the environment: the customer site, the hosted logo, and — for an order
 * whose PDF does not exist yet (a fresh Solicitud) — the customer's orders page as the download
 * target, so the design's button never points nowhere (R-09d).
 */
function defaults(
  key: TransactionalEmailKey,
): Required<
  Pick<
    TransactionalEmailData,
    "logo_url" | "whatsapp_url" | "site_url" | "link_pdf"
  >
> {
  // H-4 (R2-env-name-swap, checked): in THIS repo `PUBLIC_SITE_URL` is the dashboard itself
  // (`.env.example`: "Site URL for server-side API calls", localhost:4322) and serves
  // `public/logo-*.png`; `PUBLIC_FRONTEND_URL` is the customer site (localhost:4321), the same
  // variable `UserService` uses for the customer's `/login` link. The mapping is intentional.
  const dashboardOrigin = httpsOrigin(
    import.meta.env.PUBLIC_SITE_URL,
    DEFAULT_DASHBOARD_URL,
  );
  const customerSiteOrigin = httpsOrigin(
    import.meta.env.PUBLIC_FRONTEND_URL,
    DEFAULT_SITE_URL,
  );
  // Own email assets, trimmed and transparent. NOT `logo-*.png`: those are named backwards
  // (`logo-white.png` is the black mark for white backgrounds, `logo-black.png` is a white mark on
  // an opaque black box), so a dark header got an invisible black-on-black logo.
  const logo = DARK_HEADER.has(key)
    ? "email-logo-dark.png"
    : "email-logo-light.png";
  return {
    logo_url: import.meta.env.EMAIL_LOGO_URL || `${dashboardOrigin}/${logo}`,
    whatsapp_url: BUSINESS_WHATSAPP_URL,
    site_url: customerSiteOrigin,
    link_pdf: `${customerSiteOrigin}/cuenta/pedidos`,
  };
}

export function renderTransactionalEmail(
  key: TransactionalEmailKey,
  data: TransactionalEmailData,
): { subject: string; html: string } {
  const template = templateFor(key);
  const values: Record<string, unknown> = { ...defaults(key) };
  for (const [name, value] of Object.entries(data)) {
    if (value !== null && value !== undefined && value !== "")
      values[name] = value;
  }

  const withBlocks = template.replace(
    OPTIONAL_BLOCK,
    (_match, name: string, body: string) =>
      values[name] === undefined ? "" : body,
  );
  const html = withBlocks.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const raw = values[name];
    if (raw === undefined || raw === null) return "";
    const text = String(raw);
    return escapeHtml(URL_KEYS.has(name) ? safeUrl(text) : text);
  });

  const title =
    /<title>([\s\S]*?)<\/title>/i.exec(template)?.[1]?.trim() ??
    "Mario Hans FotoRental";
  const subject = title
    .replace(/&middot;/g, "·")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

  return { subject, html };
}
