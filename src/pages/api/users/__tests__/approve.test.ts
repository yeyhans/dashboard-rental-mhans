import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { approve, resolveAdminSession } = vi.hoisted(() => ({ approve: vi.fn(), resolveAdminSession: vi.fn() }));
vi.mock('../../../../lib/supabase', () => ({ resolveAdminSession }));
vi.mock('../../../../services/clientApprovalService', () => {
  class ClientApprovalError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return { ClientApprovalService: { approve }, ClientApprovalError };
});

import { ClientApprovalError } from '../../../../services/clientApprovalService';
import { POST } from '../[id]/approve';

const url = 'https://media.mariohans.cl/contracts/42.pdf';
function call(id = '42') {
  return POST({
    params: { id },
    request: new Request(`https://dashboard.mariohans.cl/api/users/${id}/approve`, { method: 'POST' }),
  } as any);
}
function session(role: string | null) {
  resolveAdminSession.mockResolvedValue(
    role
      ? { session: { user: { id: 'a', email: 'a@x' }, admin: { role } }, inactive: false }
      : { session: null, inactive: false },
  );
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  session('admin');
  approve.mockResolvedValue({ url_user_contrato: url });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('POST /api/users/[id]/approve', () => {
  it.each(['admin', 'super_admin'])('approves for %s', async (role) => {
    session(role);
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, url_user_contrato: url });
    expect(approve).toHaveBeenCalledWith(42);
  });

  it('forbids operators without approving', async () => {
    session('operator');
    expect((await call()).status).toBe(403);
    expect(approve).not.toHaveBeenCalled();
  });

  it('answers 401 without a session', async () => {
    session(null);
    expect((await call()).status).toBe(401);
    expect(approve).not.toHaveBeenCalled();
  });

  it.each(['abc', '42.0', '4.2e1', '42x', '0', '-1', '042', ''])('rejects id %j with 400', async (id) => {
    const res = await call(id);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'ID de usuario inválido' });
    expect(approve).not.toHaveBeenCalled();
  });

  it('passes through the service status and Spanish message', async () => {
    approve.mockRejectedValue(new ClientApprovalError(400, 'Faltan documentos: firma.'));
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Faltan documentos: firma.' });
  });

  it('hides unexpected errors', async () => {
    approve.mockRejectedValue(new Error('secret'));
    const res = await call();
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).not.toContain('secret');
  });
});
