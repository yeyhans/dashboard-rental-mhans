import type { APIRoute } from "astro";
import {
  generateUserContract,
  UserContractError,
} from "../../../services/userContractService";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "../../../lib/rateLimit";
import { TransactionalEmailService } from "../../../services/transactionalEmailService";
import { isFrontendApiKeyOrAdmin } from "../../../lib/serverApiAuth";

/**
 * Internal User Contract PDF Generation API using React-PDF
 * This API generates user contract PDFs using @react-pdf/renderer (replaces Puppeteer)
 * Called by external API and internal services.
 *
 * Auth: requires either an inter-service API key (X-API-Key matching FRONTEND_API_SECRET)
 * or an authenticated full-access dashboard session (admin / super_admin; never `operator`).
 */

export const POST: APIRoute = async (context) => {
  const { request } = context;
  try {
    // Rate limiting: 5 requests per minute
    const ip = getClientIp(request);
    const rl = checkRateLimit(ip, RATE_LIMITS.pdfGeneration);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

    // Auth validation — inter-service/API key first, then admin cookie session
    const authorized = await isFrontendApiKeyOrAdmin(context);
    if (!authorized) {
      console.error(
        "[POST /api/contracts/generate-pdf] Solicitud no autorizada",
      );
      return new Response(
        JSON.stringify({
          success: false,
          error: "No autorizado",
        }),
        {
          status: 401,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    console.log("[POST /api/contracts/generate-pdf] Solicitud autorizada");

    // Parse request body
    const requestData = await request.json();
    const { userData, uploadToR2 = true } = requestData;
    // ALWAYS send email when generating contracts
    const sendEmail = true;

    console.log("📋 Contract generation request:", {
      user_id: userData?.user_id,
      email: userData?.email,
      nombre: userData?.nombre,
      uploadToR2,
      sendEmail: sendEmail,
      note: "Email sending is ALWAYS enabled for contracts",
    });

    // Validate required parameters
    if (!userData || !userData.user_id || !userData.email) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "userData con user_id y email son requeridos",
        }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const user_id = userData.user_id;

    // Render + upload + persist profile. Throws UserContractError (nothing is written to the
    // profile unless the worker returned a valid URL).
    const { pdfBuffer, contractUrl } = await generateUserContract(
      user_id,
      userData,
      { uploadToR2 },
    );

    // Send email notification if requested
    let emailSent = false;
    console.log("🔍 Email sending check:", {
      sendEmail,
      hasContractUrl: !!contractUrl,
      hasUserEmail: !!userData.email,
    });

    if (sendEmail && contractUrl && userData.email) {
      console.log("📧 Sending contract notification email...");
      // R-09d: the approved "Contrato" design (02), with the contract just generated attached
      // (handoff §7: Contrato_arriendo.pdf). The service fails closed without the worker secret
      // and never throws; the PDF is already saved, so the email stays best effort.
      const customerName =
        `${userData.nombre || ""} ${userData.apellido || ""}`.trim();
      const emailResult = await TransactionalEmailService.sendToCustomer(
        "contrato",
        {
          email: userData.email,
          name: userData.empresa_nombre || customerName,
        },
        {
          attachment: {
            filename: "Contrato_arriendo.pdf",
            content: Buffer.from(pdfBuffer).toString("base64"),
          },
        },
      );
      emailSent = emailResult.sent;
    }

    console.log("✅ Contract PDF generation completed successfully");

    // Return success response
    return new Response(
      JSON.stringify({
        success: true,
        message: "Contrato PDF generado exitosamente",
        contractUrl: contractUrl,
        pdfUrl: contractUrl, // For compatibility
        metadata: {
          user_id: parseInt(user_id),
          email: userData.email,
          generatedAt: new Date().toISOString(),
          fileSize: pdfBuffer.byteLength,
          uploadedToR2: uploadToR2 && !!contractUrl,
          emailSent: emailSent,
          generationMethod: "react-pdf",
        },
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error(
      "💥 [POST /api/contracts/generate-pdf] contract generation error:",
      error,
    );

    // Render/validity failures keep the response the endpoint had before the T1 extraction.
    if (error instanceof UserContractError && error.code === "render_failed") {
      const cause = (error as { cause?: unknown }).cause;
      return new Response(
        JSON.stringify({
          success: false,
          message: "Error interno al generar contrato PDF",
          error: `PDF generation failed: ${cause instanceof Error ? cause.message : "Unknown error"}`,
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }
    if (error instanceof UserContractError && error.code === "invalid_pdf") {
      return new Response(
        JSON.stringify({
          success: false,
          message: "PDF generado es inválido",
          error: "Generated content is not a valid PDF",
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }

    if (error instanceof UserContractError) {
      return new Response(
        JSON.stringify({
          success: false,
          message: error.message,
          error: error.message,
          code: error.code,
        }),
        {
          status: error.code === "profile_update_failed" ? 500 : 502,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    return new Response(
      JSON.stringify({
        success: false,
        message: "Error interno al generar contrato PDF",
        error: error instanceof Error ? error.message : "Unknown error",
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
};
