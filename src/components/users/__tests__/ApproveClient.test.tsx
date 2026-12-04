import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/documentUploadService", () => ({
  uploadDocument: vi.fn(),
  updateUserProfileWithDocument: vi.fn(),
  getDocumentTypeName: vi.fn(() => ""),
}));

import UserTableView from "../UserTableView";
import UserCardView from "../UserCardView";
import { ClientApprovalHint, canApprove } from "../ClientValidation";
import type { UserProfile } from "../../../types/user";

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    user_id: 1,
    auth_uid: "a",
    email: "ana@example.com",
    nombre: "Ana",
    apellido: "Pérez",
    rut: "11.111.111-1",
    empresa_nombre: null,
    tipo_cliente: "natural",
    terminos_aceptados: false,
    url_user_contrato: null,
    url_rut_anverso: "https://m/a.pdf",
    url_rut_reverso: "https://m/b.pdf",
    url_firma: "https://m/f.png",
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as UserProfile;
}
const validated = () =>
  makeUser({
    terminos_aceptados: true,
    url_user_contrato: "https://m/c.pdf",
  });
const noop = vi.fn();
const rows = (u: UserProfile) => (
  <UserTableView
    users={[u]}
    onUserUpdated={noop}
    onViewDetails={noop}
    sessionToken="t"
  />
);
const cards = (u: UserProfile) => (
  <UserCardView
    users={[u]}
    onUserUpdated={noop}
    onViewDetails={noop}
    sessionToken="t"
  />
);
describe("Aprobar client", () => {
  it("canApprove only for non-validado clients", () => {
    expect(canApprove(makeUser())).toBe(true);
    expect(canApprove(validated())).toBe(false);
  });

  it.each([
    ["table", rows],
    ["cards", cards],
  ] as const)("%s: shows Aprobar for a non-validado client", (_n, render) => {
    expect(renderToStaticMarkup(render(makeUser()))).toContain("Aprobar");
  });

  it.each([
    ["table", rows],
    ["cards", cards],
  ] as const)("%s: hides Aprobar for a validado client", (_n, render) => {
    expect(renderToStaticMarkup(render(validated()))).not.toContain("Aprobar");
  });

  it("shows 'Listo para aprobar' when all documents are present but the contract is missing", () => {
    expect(
      renderToStaticMarkup(<ClientApprovalHint user={makeUser()} />),
    ).toContain("Listo para aprobar");
  });

  it("does not say ready when a document is missing", () => {
    expect(
      renderToStaticMarkup(
        <ClientApprovalHint user={makeUser({ url_firma: null })} />,
      ),
    ).not.toContain("Listo para aprobar");
  });
});
