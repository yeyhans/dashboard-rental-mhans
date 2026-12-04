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
