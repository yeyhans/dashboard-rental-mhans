import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/supabase", () => ({
  getServerAdmin: vi.fn(async () => null),
  // `withAuth` asks for the reason a session was refused (batch 3, `is_active`).
  resolveAdminSession: vi.fn(async () => ({ session: null, inactive: false })),
}));

/**
 * El endpoint arrastra `@react-pdf/renderer` entero por su import de `pdfService`. Este test
 * comprueba la autorización y devuelve 401 antes de renderizar nada, así que esa carga es puro
 * peso: bajo `--file-parallelism` su transform excedía el límite de la fase de recolección y la
 * suite fallaba de forma intermitente con `STACK_TRACE_ERROR` en la línea del `it`, sin relación
 * con la aserción. En serie siempre pasaba, que es la firma de una contención, no de un bug.
 */
vi.mock("../../../../lib/pdf/core/pdfService", () => ({
  generatePdfBuffer: vi.fn(async () => Buffer.from("%PDF-1.7 fake")),
}));
import { generatePdfBuffer } from "../../../../lib/pdf/core/pdfService";

const authMock = vi.hoisted(() => ({ authorized: false }));
vi.mock("../../../../lib/serverApiAuth", () => ({
  isFrontendApiKeyOrAdmin: vi.fn(async () => authMock.authorized),
}));

vi.mock("../../../../services/siteSettingsService", () => ({
  SiteSettingsService: { get: vi.fn(async () => ({})) },
}));
vi.mock("../../../../lib/pdf/mappers/contractData", () => ({
  buildUserContractData: vi.fn(() => ({ userId: 1, isCompany: false })),
}));
vi.mock("../../../../lib/pdf/components/contract/UserContractDocument", () => ({
  UserContractDocument: () => null,
}));
const emailMock = vi.hoisted(() => ({ sendToCustomer: vi.fn(async () => ({ sent: true })) }));
vi.mock("../../../../services/transactionalEmailService", () => ({
  TransactionalEmailService: emailMock,
}));

const dbMock = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      update: (data: unknown) => {
        dbMock.update(data);
        return {
          eq: (...a: unknown[]) => (
            dbMock.eq(...a),
            { select: async () => ({ data: [{ user_id: 7 }], error: null }) }
          ),
        };
      },
    }),
  }),
}));

describe("contract PDF generation authorization", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects generic Supabase bearer tokens before reading JSON", async () => {
    const json = vi.fn(async () => ({
      userData: { user_id: 1, email: "cliente@example.com" },
    }));
    const { POST } = await import("../generate-pdf");
    const request = new Request(
      "https://dashboard.mariohans.cl/api/contracts/generate-pdf",
      {
        method: "POST",
        headers: { Authorization: "Bearer customer-token" },
        body: "{}",
      },
    );
    Object.defineProperty(request, "json", { value: json });

    const response = await POST({ request } as never);

    expect(response.status).toBe(401);
    expect(json).not.toHaveBeenCalled();
    // The first dynamic import of the PDF route is slow under a loaded full-suite run (5 s default).
  }, 30_000);

  describe("upload failures (S4)", () => {
    const userData = {
      user_id: 7,
      email: "cliente@example.com",
      nombre: "Ana",
      terminos_aceptados: true,
    };

    let callCount = 0;
    async function call() {
      const { POST } = await import("../generate-pdf");
      const request = new Request("https://dashboard.mariohans.cl/api/contracts/generate-pdf", {
        method: "POST",
        headers: { "X-API-Key": "k", "cf-connecting-ip": `10.0.0.${++callCount}` },
        body: JSON.stringify({ userData }),
      });
      const response = await POST({ request } as never);
      return { response, body: await response.json() };
    }

    beforeEach(() => {
      authMock.authorized = true;
      dbMock.update.mockClear();
      dbMock.eq.mockClear();
      emailMock.sendToCustomer.mockClear();
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it.each([401, 500])("returns non-2xx and writes nothing when the worker answers %i", async (status) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status })));
      const { response, body } = await call();
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(body.success).toBe(false);
      expect(body.message).toMatch(/contrato/i);
      expect(body.contractUrl).toBeUndefined();
      expect(dbMock.update).not.toHaveBeenCalled();
      expect(emailMock.sendToCustomer).not.toHaveBeenCalled();
    });

    it("keeps the pre-T1 500 contract when rendering throws", async () => {
      vi.mocked(generatePdfBuffer).mockRejectedValueOnce(new Error("boom render"));
      const { response, body } = await call();
      expect(response.status).toBe(500);
      expect(body).toEqual({
        success: false,
        message: "Error interno al generar contrato PDF",
        error: "PDF generation failed: boom render",
      });
      expect(dbMock.update).not.toHaveBeenCalled();
    });

    it("keeps the pre-T1 500 contract when the PDF is invalid", async () => {
      vi.mocked(generatePdfBuffer).mockResolvedValueOnce(Buffer.from("not a pdf"));
      const { response, body } = await call();
      expect(response.status).toBe(500);
      expect(body).toEqual({
        success: false,
        message: "PDF generado es inválido",
        error: "Generated content is not a valid PDF",
      });
    });

    it("answers 502 for worker upload failures", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
      expect((await call()).response.status).toBe(502);
    });

    it("returns non-2xx when the worker returns an invalid URL", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "not a url" })));
      const { response, body } = await call();
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(body.success).toBe(false);
      expect(dbMock.update).not.toHaveBeenCalled();
    });

    it("persists url_user_contrato and terminos_aceptados and keeps the response shape on success", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "https://r2.example/contract.pdf" })));
      const { response, body } = await call();
      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        success: true,
        message: "Contrato PDF generado exitosamente",
        contractUrl: "https://r2.example/contract.pdf",
        pdfUrl: "https://r2.example/contract.pdf",
        metadata: { user_id: 7, email: "cliente@example.com", uploadedToR2: true, emailSent: true, generationMethod: "react-pdf" },
      });
      expect(dbMock.update).toHaveBeenCalledWith(
        expect.objectContaining({ url_user_contrato: "https://r2.example/contract.pdf", terminos_aceptados: "1", nombre: "Ana" }),
      );
      expect(dbMock.eq).toHaveBeenCalledWith("user_id", 7);
      expect(emailMock.sendToCustomer).toHaveBeenCalledTimes(1);
    });
  });
});
