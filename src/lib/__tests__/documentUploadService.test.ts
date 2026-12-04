import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../authService', () => ({ makeAuthenticatedRequest: vi.fn() }));
import { uploadDocumentWithUpdate, validateDocumentFile } from '../documentUploadService';

afterEach(() => vi.unstubAllGlobals());

it('create/edit upload uses the dashboard session and never calls the worker from the browser', async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ success: true, url: 'https://media.mariohans.cl/users/document.pdf' }));
  vi.stubGlobal('fetch', fetchMock);
  const file = new File(['pdf'], 'id.pdf', { type: 'application/pdf' });
  expect((await uploadDocumentWithUpdate(file, 'rut_anverso', '42', 'user-token')).success).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/users/documents');
  expect(init.credentials).toBe('same-origin');
  expect(init.headers).toBeUndefined();
  expect(init.body.get('file')).toBe(file);
});

it('validates the hosting-safe document limit before upload', () => {
  expect(validateDocumentFile(new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'id.pdf', { type: 'application/pdf' })).valid).toBe(false);
});

it.each(['image/png', 'image/jpeg'])('accepts %s as a firma', (type) => {
  expect(validateDocumentFile(new File(['x'], 'f', { type }), 'firma').valid).toBe(true);
});

it.each(['application/pdf', 'image/webp'])('rejects %s as a firma (the contract renderer cannot draw it)', (type) => {
  const result = validateDocumentFile(new File(['x'], 'f', { type }), 'firma');
  expect(result.valid).toBe(false);
  expect(result.error).toMatch(/firma/i);
});

it('keeps PDF and WebP valid for the other documents', () => {
  expect(validateDocumentFile(new File(['x'], 'f', { type: 'application/pdf' }), 'rut_anverso').valid).toBe(true);
  expect(validateDocumentFile(new File(['x'], 'f', { type: 'image/webp' })).valid).toBe(true);
});
