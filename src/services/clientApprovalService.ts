import { UserService } from "./userService";
import { generateUserContract, UserContractError } from "./userContractService";
import { missingApprovalDocuments, type ClientProfileLike } from "../lib/clientStatus";

/** Typed failure: `status` is the HTTP status to answer, `message` is Spanish and client-safe. */
export class ClientApprovalError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ClientApprovalError";
    this.status = status;
  }
}

function isUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** First value that is not empty/whitespace, so a blank newer field never masks a legacy URL. */
function firstNonBlank(...values: unknown[]): string | null {
  const found = values.find((v) => typeof v === 'string' && v.trim());
  return (found as string | undefined) ?? null;
}

function toProfileLike(user: Record<string, any>): ClientProfileLike {
  return {
    tipoCliente: user.tipo_cliente ?? null,
    contractUrl: user.url_user_contrato ?? null,
    rutFrontUrl: user.url_rut_anverso ?? null,
    rutBackUrl: user.url_rut_reverso ?? null,
    signatureUrl: user.url_firma ?? null,
    companyErutUrl: firstNonBlank(user.new_url_e_rut_empresa, user.url_empresa_erut),
    termsAccepted: Boolean(user.terminos_aceptados),
  };
}

export class ClientApprovalService {
  /**
   * Approve a client = generate + upload the contract and accept the terms on their behalf.
   * The profile is only written by the contract service after render and upload succeed.
   */
  static async approve(userId: number): Promise<{ url_user_contrato: string }> {
    const user = await UserService.getUserById(userId);
    if (!user) throw new ClientApprovalError(404, "No encontramos al usuario.");

    const missing = missingApprovalDocuments(toProfileLike(user));
    if (missing.length > 0) {
      throw new ClientApprovalError(
        400,
        `Para aprobar al cliente faltan estos documentos: ${missing.join(", ")}. Súbelos y vuelve a intentar.`,
      );
    }

    try {
      const { contractUrl } = await generateUserContract(
        userId,
        { ...user, terminos_aceptados: true },
        { uploadToR2: true, persist: "contract-only" },
      );
      if (!isUrl(contractUrl)) {
        throw new ClientApprovalError(
          502,
          "No se pudo guardar el contrato del cliente. Inténtalo nuevamente.",
        );
      }
      return { url_user_contrato: contractUrl };
    } catch (error) {
      if (error instanceof ClientApprovalError) throw error;
      console.error("[ClientApprovalService.approve] Failed", { userId, error });
      if (error instanceof UserContractError) {
        const upstream = error.code !== "render_failed" && error.code !== "invalid_pdf";
        throw new ClientApprovalError(upstream ? 502 : 500, error.message);
      }
      throw new ClientApprovalError(
        500,
        "No se pudo aprobar al cliente. Inténtalo nuevamente.",
      );
    }
  }
}
