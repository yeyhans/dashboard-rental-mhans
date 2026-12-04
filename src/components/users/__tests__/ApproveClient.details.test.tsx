import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// Radix portals render nothing in static markup; inline the dialog so the ficha content is visible.
vi.mock("../../ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

import UserDetailsDialog from "../UserDetailsDialog";
import type { UserProfile } from "../../../types/user";

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    user_id: 1,
    auth_uid: "a",
    email: "ana@example.com",
    nombre: "Ana",
    apellido: "Pérez",
    rut: "11.111.111-1",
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
const render = (u: UserProfile) =>
  renderToStaticMarkup(
    <UserDetailsDialog
      user={u}
      isOpen
      onClose={vi.fn()}
      onUserUpdated={vi.fn()}
      sessionToken="t"
    />,
  );

describe("UserDetailsDialog Aprobar", () => {
  it("shows Aprobar and 'Listo para aprobar' when only the contract is missing", () => {
    const html = render(makeUser());
    expect(html).toContain("Aprobar");
    expect(html).toContain("Listo para aprobar");
  });

  it("names the document blocking approval", () => {
    const html = render(makeUser({ url_firma: null }));
    expect(html).not.toContain("Listo para aprobar");
    expect(html).toContain("Para aprobar falta: firma");
  });

  it("hides Aprobar for a validado client", () => {
    const html = render(
      makeUser({ terminos_aceptados: true, url_user_contrato: "https://m/c.pdf" }),
    );
    expect(html).not.toContain("Aprobar");
    expect(html).not.toContain("Listo para aprobar");
  });
});
