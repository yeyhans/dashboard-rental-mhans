import { createEmailWorkerHeaders, getEmailWorkerUrl, isEmailWorkerAuthConfigured } from '../lib/emailWorkerService';
import { fetchWithTimeout } from '../lib/fetchWithTimeout';
import type { DocumentType } from '../lib/documentUploadService';
import { UserService } from './userService';

const DOCUMENT_FIELDS = {
  rut_anverso: 'url_rut_anverso',
  rut_reverso: 'url_rut_reverso',
  e_rut_empresa: 'new_url_e_rut_empresa',
  firma: 'url_firma',
} as const;
const MAX_BYTES = 4 * 1024 * 1024;
const MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

async function isPngOrJpeg(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, PNG_MAGIC.length).arrayBuffer());
  const starts = (magic: number[]) => magic.every((byte, i) => head[i] === byte);
  if (file.type === 'image/png') return starts(PNG_MAGIC);
  if (file.type === 'image/jpeg' || file.type === 'image/jpg') return starts(JPEG_MAGIC);
  return false;
}

export class UserDocumentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'UserDocumentError';
  }
}

export class UserDocumentService {
  static async upload(form: FormData): Promise<string> {
    const file = form.get('file');
    const userId = form.get('userId');
    const documentType = form.get('documentType');
    if (!(file instanceof File) || !file.size) {
      throw new UserDocumentError('Debes adjuntar un archivo que no esté vacío.', 400);
    }
    if (file.size > MAX_BYTES) {
      throw new UserDocumentError('El archivo es demasiado grande. Máximo 4MB permitido.', 413);
    }
    if (!MIME_TYPES.includes(file.type)) {
      throw new UserDocumentError('Solo se permiten imágenes JPEG, PNG, WebP y documentos PDF.', 400);
    }
    if (typeof documentType !== 'string' || !Object.hasOwn(DOCUMENT_FIELDS, documentType)) {
      throw new UserDocumentError('Tipo de documento inválido.', 400);
    }
    // The contract renderer can only embed PNG/JPEG, so check the declared type and the real bytes.
    if (documentType === 'firma' && !(await isPngOrJpeg(file))) {
      throw new UserDocumentError('La firma debe ser una imagen PNG o JPEG.', 400);
    }
    if (typeof userId !== 'string' || !userId) {
      throw new UserDocumentError('ID de usuario inválido.', 400);
    }
    const numericId = /^\d+$/.test(userId) ? Number(userId) : null;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId);
    if (numericId !== null ? !Number.isSafeInteger(numericId) || numericId <= 0 : !isUuid) {
      throw new UserDocumentError('ID de usuario inválido.', 400);
    }
    const user = numericId !== null
      ? await UserService.getUserById(numericId)
      : await UserService.getUserByAuthUid(userId);
    if (!user) throw new UserDocumentError('Usuario no encontrado.', 404);
    if (!isEmailWorkerAuthConfigured()) {
      throw new UserDocumentError('La subida de documentos no está configurada. Contacta al administrador.', 503);
    }

    const upload = new FormData();
    upload.append('file', file);
    upload.append('documentType', documentType);
    upload.append('userId', String(user.user_id));
    // Reuse the server-only credential, but let fetch supply the multipart boundary.
    const headers = new Headers(createEmailWorkerHeaders());
    headers.delete('Content-Type');
    const response = await fetchWithTimeout(`${getEmailWorkerUrl()}/upload-file-only`, {
      method: 'POST', headers, body: upload,
    }, 20_000);
    if (!response.ok) {
      console.error('[UserDocumentService] Worker upload failed', { userId: user.user_id, status: response.status });
      throw new UserDocumentError('No se pudo subir el documento. Inténtalo nuevamente.', 502);
    }
    const data = await response.json();
    if (!data.success || typeof data.url !== 'string' || !data.url.startsWith('https://media.mariohans.cl/users/')) {
      throw new UserDocumentError('El servicio de documentos devolvió una respuesta inválida.', 502);
    }
    // Do not report success until the profile references the uploaded object.
    await UserService.updateUser(user.user_id, { [DOCUMENT_FIELDS[documentType as DocumentType]]: data.url });
    return data.url;
  }
}
