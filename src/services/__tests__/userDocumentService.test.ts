import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getUserById, getUserByAuthUid, updateUser, resolveAdminSession } = vi.hoisted(() => ({
  getUserById: vi.fn(), getUserByAuthUid: vi.fn(), updateUser: vi.fn(), resolveAdminSession: vi.fn(),
}));
vi.mock('../userService', () => ({ UserService: { getUserById, getUserByAuthUid, updateUser } }));
vi.mock('../../lib/supabase', () => ({ resolveAdminSession }));

import { UserDocumentService } from '../userDocumentService';
import { POST } from '../../pages/api/users/documents';

const fetchMock = vi.fn();
const url = 'https://media.mariohans.cl/users/rut_anverso/42_doc.pdf';
function form(type = 'rut_anverso', userId = '42', file = new File(['%PDF-1.7'], 'document.pdf', { type: 'application/pdf' })) {
  const result = new FormData();
  result.append('file', file);
  result.append('documentType', type);
  result.append('userId', userId);
  return result;
}
function context(body: BodyInit = form()) {
  return { request: new Request('https://dashboard.mariohans.cl/api/users/documents', { method: 'POST', body }) } as any;
}
beforeEach(() => {
  vi.stubEnv('EMAIL_WORKER_SHARED_SECRET', 'server-secret');
  vi.stubEnv('EMAIL_WORKER_URL', 'https://worker.test');
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  getUserById.mockResolvedValue({ user_id: 42 });
  getUserByAuthUid.mockResolvedValue({ user_id: 42 });
  updateUser.mockResolvedValue({ user_id: 42 });
  fetchMock.mockImplementation(async () => Response.json({ success: true, url }));
  resolveAdminSession.mockResolvedValue({ session: { user: { id: 'admin' }, admin: { role: 'admin' } }, inactive: false });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('authenticated user document upload', () => {
  it.each([
    ['rut_anverso', 'url_rut_anverso'], ['rut_reverso', 'url_rut_reverso'],
    ['e_rut_empresa', 'new_url_e_rut_empresa'], ['firma', 'url_firma'],
  ])('uploads and saves %s server-side', async (type, field) => {
    const file = type === 'firma'
      ? new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'firma.png', { type: 'image/png' })
      : undefined;
    expect(await UserDocumentService.upload(form(type, '42', file))).toBe(url);
    const [target, init] = fetchMock.mock.calls[0];
    expect(target).toBe('https://worker.test/upload-file-only');
    expect(init.headers.get('Authorization')).toBe('Bearer server-secret');
    expect(init.headers.has('Content-Type')).toBe(false);
    expect(init.body.get('userId')).toBe('42');
    expect(updateUser).toHaveBeenCalledWith(42, { [field]: url });
  });
  it.each([
    new File(['%PDF-1.7'], 'firma.pdf', { type: 'application/pdf' }),
    new File(['RIFF....WEBPVP8 '], 'firma.webp', { type: 'image/webp' }),
    new File(['<svg/>'], 'firma.png', { type: 'image/png' }),
  ])('rejects a firma that is not a real PNG/JPEG before contacting the worker', async (file) => {
    await expect(UserDocumentService.upload(form('firma', '42', file))).rejects.toMatchObject({
      status: 400,
      message: 'La firma debe ser una imagen PNG o JPEG.',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });
  it.each([
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png'],
    [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]), 'image/jpeg'],
  ])('uploads a firma %#', async (bytes, type) => {
    const file = new File([bytes], 'firma', { type });
    expect(await UserDocumentService.upload(form('firma', '42', file))).toBe(url);
    expect(updateUser).toHaveBeenCalledWith(42, { url_firma: url });
  });
  it('resolves auth_uid before naming and updating the document', async () => {
    const id = '12345678-1234-1234-1234-123456789abc';
    await UserDocumentService.upload(form('rut_anverso', id));
    expect(getUserByAuthUid).toHaveBeenCalledWith(id);
    expect(fetchMock.mock.calls[0][1].body.get('userId')).toBe('42');
  });
  it.each([['__proto__', '42'], ['rut_anverso', '../42'], ['rut_anverso', '0']])('rejects invalid type or ID', async (type, id) => {
    await expect(UserDocumentService.upload(form(type, id))).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    new File([], 'empty.pdf', { type: 'application/pdf' }),
    new File(['x'], 'script.html', { type: 'text/html' }),
    new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.pdf', { type: 'application/pdf' }),
  ])('rejects empty, unsupported or oversized files before contacting the worker', async (file) => {
    await expect(UserDocumentService.upload(form('rut_anverso', '42', file))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('rejects a missing user before writing an object', async () => {
    getUserById.mockResolvedValue(null);
    await expect(UserDocumentService.upload(form())).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('fails closed without a server credential', async () => {
    vi.stubEnv('EMAIL_WORKER_SHARED_SECRET', '');
    await expect(UserDocumentService.upload(form())).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('does not update the profile after a worker 401', async () => {
    fetchMock.mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    await expect(UserDocumentService.upload(form())).rejects.toMatchObject({ status: 502 });
    expect(updateUser).not.toHaveBeenCalled();
  });
  it('does not report success when saving the profile fails', async () => {
    updateUser.mockRejectedValue(new Error('database unavailable'));
    expect((await POST(context())).status).toBe(500);
  });
  it('rejects unexpected worker responses without updating the profile', async () => {
    fetchMock.mockResolvedValue(Response.json({ success: true, url: 'javascript:alert(1)' }));
    await expect(UserDocumentService.upload(form())).rejects.toMatchObject({ status: 502 });
    expect(updateUser).not.toHaveBeenCalled();
  });
  it('requires an admin session using the real auth middleware', async () => {
    resolveAdminSession.mockResolvedValue({ session: null, inactive: false });
    expect((await POST(context())).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('forbids warehouse operators', async () => {
    resolveAdminSession.mockResolvedValue({ session: { user: { id: 'operator' }, admin: { role: 'operator' } }, inactive: false });
    expect((await POST(context())).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('returns the saved URL to the admin without exposing the worker credential', async () => {
    const response = await POST(context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, url });
  });
  it('rejects a malformed multipart request', async () => {
    expect((await POST(context('not a multipart form'))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
