import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/authService", () => ({ makeAuthenticatedRequest: vi.fn() }));

import DocumentUploadSection from "../DocumentUploadSection";

describe("DocumentUploadSection firma", () => {
  it("offers a Firma upload in edit mode (with userId)", () => {
    const html = renderToStaticMarkup(
      <DocumentUploadSection userId="42" sessionToken="t" tipoCliente="natural" />,
    );
    expect(html).toContain("Firma");
  });

  it("offers a Firma upload in create mode (without userId)", () => {
    const html = renderToStaticMarkup(
      <DocumentUploadSection sessionToken="t" tipoCliente="natural" />,
    );
    expect(html).toContain("Firma");
  });

  it("marks the firma as uploaded when url_firma is on file", () => {
    const html = renderToStaticMarkup(
      <DocumentUploadSection
        userId="42"
        sessionToken="t"
        documentUrls={{ url_firma: "https://m/f.png" }}
      />,
    );
    expect(html).toContain("Subido");
  });

  it("restricts the firma input to PNG/JPEG (the contract renderer cannot draw PDF or WebP)", () => {
    const html = renderToStaticMarkup(
      <DocumentUploadSection userId="42" sessionToken="t" />,
    );
    expect(html).toContain('accept="image/png,image/jpeg"');
  });
});
