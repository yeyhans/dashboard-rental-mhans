import type { APIRoute } from 'astro';
import { withAuth } from '../../../middleware/auth';
import { UserDocumentError, UserDocumentService } from '../../../services/userDocumentService';

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export const POST: APIRoute = withAuth(async (context) => {
  let form: FormData;
  try {
    form = await context.request.formData();
  } catch {
    return json({ success: false, error: 'Debes enviar un formulario con el documento.' }, 400);
  }
  try {
    const url = await UserDocumentService.upload(form);
    return json({ success: true, url }, 200);
  } catch (error) {
    console.error('[POST /api/users/documents] Upload failed', { error, adminId: context.user?.id });
    return json({ success: false, error: error instanceof UserDocumentError
      ? error.message : 'No se pudo guardar el documento. Inténtalo nuevamente.' },
    error instanceof UserDocumentError ? error.status : 500);
  }
});
