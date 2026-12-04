import type { APIRoute } from 'astro';
import { withAuth } from '../../../../middleware/auth';
import { ClientApprovalError, ClientApprovalService } from '../../../../services/clientApprovalService';

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Admin approval: generate the contract and accept terms. Role gating (operators 403) lives in withAuth. */
export const POST: APIRoute = withAuth(async (context) => {
  const rawId = String(context.params.id ?? '');
  const userId = Number(rawId);
  if (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(userId)) {
    return json({ success: false, error: 'ID de usuario inválido' }, 400);
  }
  try {
    const { url_user_contrato } = await ClientApprovalService.approve(userId);
    return json({ success: true, url_user_contrato }, 200);
  } catch (error) {
    console.error('[POST /api/users/[id]/approve] Approval failed', { error, userId, adminId: context.user?.id });
    if (error instanceof ClientApprovalError) return json({ success: false, error: error.message }, error.status);
    return json({ success: false, error: 'No se pudo aprobar al cliente. Inténtalo nuevamente.' }, 500);
  }
});
