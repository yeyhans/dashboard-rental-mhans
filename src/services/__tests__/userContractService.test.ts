import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/pdf/core/pdfService", () => ({
  generatePdfBuffer: vi.fn(async () => Buffer.from("%PDF-1.7 fake")),
}));
vi.mock("../siteSettingsService", () => ({
  SiteSettingsService: { get: vi.fn(async () => ({})) },
}));
vi.mock("../../lib/pdf/mappers/contractData", () => ({
  buildUserContractData: vi.fn(() => ({ userId: 1 })),
}));
vi.mock("../../lib/pdf/components/contract/UserContractDocument", () => ({
  UserContractDocument: () => null,
}));

const db = vi.hoisted(() => ({
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  error: null as unknown,
  rows: [{ user_id: 7 }] as unknown[],
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      update: (d: unknown) => {
        db.update(d);
        return {
          eq: (...a: unknown[]) => (
            db.eq(...a),
            { select: async (cols: string) => (db.select(cols), { data: db.rows, error: db.error }) }
          ),
        };
      },
    }),
  }),
}));

import { generateUserContract, UserContractError } from "../userContractService";

const userData = { email: "a@b.cl", nombre: "Ana", terminos_aceptados: true };

describe("generateUserContract", () => {
  beforeEach(() => {
    db.update.mockClear();
    db.eq.mockClear();
    db.select.mockClear();
    db.error = null;
    db.rows = [{ user_id: 7 }];
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([401, 500])("throws upload_failed and writes nothing on worker %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { status })));
    await expect(generateUserContract(7, userData)).rejects.toMatchObject({ code: "upload_failed" });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("throws upload_failed when fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); }));
    const err = await generateUserContract(7, userData).catch((e) => e);
    expect(err).toBeInstanceOf(UserContractError);
    expect(err.code).toBe("upload_failed");
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each([{}, { url: "" }, { url: "nope" }, { url: "ftp://x/y.pdf" }])(
    "throws invalid_upload_url for %j", async (payload) => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(payload)));
      await expect(generateUserContract(7, userData)).rejects.toMatchObject({ code: "invalid_upload_url" });
      expect(db.update).not.toHaveBeenCalled();
    });

  it("persists contract url and terms on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "https://r2.example/c.pdf" })));
    const r = await generateUserContract(7, userData);
    expect(r.contractUrl).toBe("https://r2.example/c.pdf");
    expect(db.update).toHaveBeenCalledWith(
      expect.objectContaining({ url_user_contrato: "https://r2.example/c.pdf", terminos_aceptados: "1", nombre: "Ana" }),
    );
    expect(db.eq).toHaveBeenCalledWith("user_id", 7);
  });

  it("throws profile_update_failed when the DB update errors", async () => {
    db.error = { message: "db" };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "https://r2.example/c.pdf" })));
    await expect(generateUserContract(7, userData)).rejects.toMatchObject({ code: "profile_update_failed" });
  });

  it("skips upload and profile write when uploadToR2 is false", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const r = await generateUserContract(7, userData, { uploadToR2: false });
    expect(r.contractUrl).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("throws profile_update_failed when the update matched zero rows", async () => {
    db.rows = [];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "https://r2.example/c.pdf" })));
    await expect(generateUserContract(7, userData)).rejects.toMatchObject({ code: "profile_update_failed" });
    expect(db.select).toHaveBeenCalledWith("user_id");
  });

  it("with persist 'contract-only' writes exactly the contract url, terms=true and updated_at", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "https://r2.example/c.pdf" })));
    const full = { ...userData, url_firma: "https://old/firma.png", url_rut_anverso: "https://old/a.pdf" };
    await generateUserContract(7, full, { persist: "contract-only" });
    expect(db.update).toHaveBeenCalledTimes(1);
    const written = db.update.mock.calls[0][0];
    expect(Object.keys(written).sort()).toEqual(["terminos_aceptados", "updated_at", "url_user_contrato"]);
    expect(written.url_user_contrato).toBe("https://r2.example/c.pdf");
    expect(written.terminos_aceptados).toBe(true);
  });

  it("with persist 'contract-only' also fails on zero updated rows", async () => {
    db.rows = [];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ url: "https://r2.example/c.pdf" })));
    await expect(generateUserContract(7, userData, { persist: "contract-only" })).rejects.toMatchObject({
      code: "profile_update_failed",
    });
  });
});
