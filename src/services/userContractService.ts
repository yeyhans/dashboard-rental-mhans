import React from "react";
import { UserContractDocument } from "../lib/pdf/components/contract/UserContractDocument";
import { SiteSettingsService } from "./siteSettingsService";
import { buildUserContractData } from "../lib/pdf/mappers/contractData";
import { generatePdfBuffer } from "../lib/pdf/core/pdfService";
import { createWorkerAuthHeaders } from "../lib/emailWorkerService";

export type UserContractErrorCode =
  | "render_failed"
  | "invalid_pdf"
  | "upload_failed"
  | "invalid_upload_url"
  | "profile_update_failed";

/** Typed failure: `message` is Spanish and safe to show; `cause`/`detail` stay server-side. */
export class UserContractError extends Error {
  readonly code: UserContractErrorCode;
  readonly detail?: string;
  constructor(
    code: UserContractErrorCode,
    message: string,
    options?: { detail?: string; cause?: unknown },
  ) {
    super(message);
    this.name = "UserContractError";
    this.code = code;
    this.detail = options?.detail;
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }
}

export interface GenerateUserContractOptions {
  /** Upload to R2 through the worker and persist the profile. Default true. */
  uploadToR2?: boolean;
  /**
   * What to write to the profile after a successful upload. `"full"` (default, "Regenerar
   * contrato") also saves the allowlisted profile fields in `userData`. `"contract-only"`
   * writes just `url_user_contrato`, `terminos_aceptados = true` and `updated_at`, so an
   * approval never replays a stale profile snapshot over a concurrent edit.
   */
  persist?: "full" | "contract-only";
}

export interface GenerateUserContractResult {
  pdfBuffer: Buffer;
  /** null only when `uploadToR2` is false. */
  contractUrl: string | null;
}

function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** Profile columns persisted along with the contract URL (same set the endpoint always wrote). */
const PROFILE_FIELDS = [
  "nombre", "apellido", "email", "rut", "direccion", "ciudad", "pais", "telefono",
  "instagram", "fecha_nacimiento", "tipo_cliente", "usuario",
  "empresa_nombre", "empresa_rut", "empresa_ciudad", "empresa_direccion",
  "url_rut_anverso", "url_rut_reverso", "url_firma", "url_empresa_erut",
  "new_url_e_rut_empresa",
] as const;

function buildContractOnlyUpdate(contractUrl: string) {
  return {
    url_user_contrato: contractUrl,
    terminos_aceptados: true,
    updated_at: new Date().toISOString(),
  };
}

function buildProfileUpdate(userData: Record<string, any>, contractUrl: string) {
  const updateData: Record<string, any> = {
    url_user_contrato: contractUrl,
    updated_at: new Date().toISOString(),
  };
  for (const field of PROFILE_FIELDS) {
    if (userData[field]) updateData[field] = userData[field];
  }
  if (userData.terminos_aceptados !== undefined) {
    updateData.terminos_aceptados =
      userData.terminos_aceptados === true || userData.terminos_aceptados === "1"
        ? "1"
        : "0";
  }
  return updateData;
}

/**
 * Renders the user's rental contract, uploads it to R2 via the worker and stores
 * `url_user_contrato` (+ the profile fields in `userData`). Throws `UserContractError`
 * when rendering, upload or persistence fails; the profile is untouched in the first two
 * upload failure modes (nothing is written until the worker returned a valid URL).
 */
export async function generateUserContract(
  userId: number | string,
  userData: Record<string, any>,
  options: GenerateUserContractOptions = {},
): Promise<GenerateUserContractResult> {
  const uploadToR2 = options.uploadToR2 ?? true;
  const ctx = `[userContractService] user_id=${userId}`;

  // 1. Render
  let pdfBuffer: Buffer;
  try {
    const settings = await SiteSettingsService.get();
    const contractData = buildUserContractData({ ...userData, user_id: userId }, new Date(), settings);
    pdfBuffer = await generatePdfBuffer({
      document: React.createElement(UserContractDocument, { data: contractData }),
    });
  } catch (error) {
    console.error(`${ctx} PDF render failed:`, error);
    throw new UserContractError(
      "render_failed",
      "No se pudo generar el contrato PDF. Inténtalo nuevamente.",
      { cause: error },
    );
  }

  const header = String.fromCharCode(...new Uint8Array(pdfBuffer).slice(0, 4));
  if (!header.startsWith("%PDF")) {
    console.error(`${ctx} generated content is not a valid PDF`);
    throw new UserContractError(
      "invalid_pdf",
      "El contrato generado es inválido. Inténtalo nuevamente.",
    );
  }

  if (!uploadToR2) return { pdfBuffer, contractUrl: null };

  // 2. Upload
  const workerUrl =
    import.meta.env.PUBLIC_CLOUDFLARE_WORKER_URL || "https://workers.mariohans.cl";
  const filename = `contract_${userId}_${new Date().toISOString().split("T")[0].replace(/-/g, "")}_${Date.now()}.pdf`;

  let contractUrl: string;
  try {
    const formData = new FormData();
    formData.append("file", new Blob([pdfBuffer], { type: "application/pdf" }), filename);
    formData.append("documentType", "contract");
    formData.append("userId", String(userId));

    const response = await fetch(`${workerUrl}/upload-file-only`, {
      method: "POST",
      body: formData,
      headers: createWorkerAuthHeaders(),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.error(`${ctx} worker upload failed:`, response.status, body);
      throw new UserContractError(
        "upload_failed",
        "No se pudo subir el contrato al almacenamiento. Inténtalo nuevamente.",
        { detail: `worker status ${response.status}` },
      );
    }

    const result = await response.json().catch(() => null);
    if (!isValidHttpUrl(result?.url)) {
      console.error(`${ctx} worker returned an invalid URL:`, result);
      throw new UserContractError(
        "invalid_upload_url",
        "El almacenamiento no devolvió una URL válida para el contrato. Inténtalo nuevamente.",
      );
    }
    contractUrl = result.url;
  } catch (error) {
    if (error instanceof UserContractError) throw error;
    console.error(`${ctx} worker upload threw:`, error);
    throw new UserContractError(
      "upload_failed",
      "No se pudo subir el contrato al almacenamiento. Inténtalo nuevamente.",
      { cause: error },
    );
  }

  // 3. Persist (only reached with a valid URL)
  try {
    const { createClient } = await import("@supabase/supabase-js");
    const supabase = createClient(
      import.meta.env.PUBLIC_SUPABASE_URL!,
      import.meta.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
    const { data, error } = await supabase
      .from("user_profiles")
      .update(
        options.persist === "contract-only"
          ? buildContractOnlyUpdate(contractUrl)
          : buildProfileUpdate(userData, contractUrl),
      )
      .eq("user_id", parseInt(String(userId)))
      .select("user_id");
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error("No profile row was updated");
    }
  } catch (error) {
    console.error(`${ctx} profile update failed:`, error);
    throw new UserContractError(
      "profile_update_failed",
      "El contrato se generó pero no se pudo guardar en el perfil del cliente. Inténtalo nuevamente.",
      { cause: error },
    );
  }

  return { pdfBuffer, contractUrl };
}
