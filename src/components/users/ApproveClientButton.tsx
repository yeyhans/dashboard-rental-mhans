import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Button } from "../ui/button";
import type { UserProfile } from "../../types/user";
import { enhanceUser } from "./utils/userUtils";
import { canApprove } from "./ClientValidation";

interface ApproveClientButtonProps {
  user: UserProfile;
  sessionToken: string;
  /** Called with the refreshed profile (contract saved, terms accepted) after a successful approval. */
  onApproved: (user: UserProfile) => void;
  size?: "sm" | "default";
}

/** "Aprobar" button + confirmation. Renders nothing for clients that are already `validado`. */
const ApproveClientButton = ({
  user,
  sessionToken,
  onApproved,
  size = "sm",
}: ApproveClientButtonProps) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  if (!canApprove(user)) return null;

  const handleApprove = async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/users/${user.user_id}/approve`, {
        method: "POST",
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success || !result.url_user_contrato) {
        throw new Error(result.error || "No se pudo aprobar al cliente.");
      }
      onApproved({
        ...user,
        url_user_contrato: result.url_user_contrato,
        terminos_aceptados: true,
      });
      toast.success(`${enhanceUser(user).fullName} fue aprobado`, {
        description: "Se generó el contrato y se aceptaron los términos.",
      });
      setOpen(false);
    } catch (error) {
      console.error("[ApproveClientButton] Error:", {
        userId: user.user_id,
        error,
      });
      toast.error(
        error instanceof Error ? error.message : "No se pudo aprobar al cliente.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Button
        variant="default"
        size={size}
        onClick={() => setOpen(true)}
        className="cursor-pointer"
      >
        <CheckCircle2 className="h-4 w-4 mr-1" />
        Aprobar
      </Button>
      <Dialog open={open} onOpenChange={(next) => !loading && setOpen(next)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Aprobar cliente</DialogTitle>
            <DialogDescription>
              Se generará el contrato de {enhanceUser(user).fullName} y se
              aceptarán los términos en su nombre. Después podrá hacer
              solicitudes de arriendo. Se verificará que estén los documentos
              necesarios.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={loading}
              className="cursor-pointer"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleApprove}
              disabled={loading}
              className="cursor-pointer"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4 mr-2" />
              )}
              {loading ? "Aprobando..." : "Confirmar aprobación"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ApproveClientButton;
