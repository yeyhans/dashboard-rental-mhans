import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getUserById, generateUserContract } = vi.hoisted(() => ({
  getUserById: vi.fn(), generateUserContract: vi.fn(),
}));
vi.mock('../userService', () => ({ UserService: { getUserById } }));
vi.mock('../userContractService', () => {
  class UserContractError extends Error {
    code: string;
    constructor(code: string, message: string) { super(message); this.code = code; }
  }
  return { generateUserContract, UserContractError };
});

import { ClientApprovalError, ClientApprovalService } from '../clientApprovalService';
import { UserContractError } from '../userContractService';

const contractUrl = 'https://media.mariohans.cl/contracts/42.pdf';
const fullProfile = {
  user_id: 42, nombre: 'Ana', tipo_cliente: 'natural',
  url_rut_anverso: 'https://m/a.pdf', url_rut_reverso: 'https://m/b.pdf', url_firma: 'https://m/f.png',
};

async function rejection(promise: Promise<unknown>): Promise<ClientApprovalError> {
  try { await promise; } catch (e) { return e as ClientApprovalError; }
  throw new Error('expected rejection');
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  getUserById.mockResolvedValue({ ...fullProfile });
  generateUserContract.mockResolvedValue({ pdfBuffer: Buffer.from('x'), contractUrl });
});

describe('ClientApprovalService.approve', () => {
  it.each([
    ['url_rut_anverso', 'cédula (anverso)'],
    ['url_rut_reverso', 'cédula (reverso)'],
    ['url_firma', 'firma'],
  ])('answers 400 listing the missing %s and does not generate a contract', async (field, label) => {
    getUserById.mockResolvedValue({ ...fullProfile, [field]: null });
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error).toBeInstanceOf(ClientApprovalError);
    expect(error.status).toBe(400);
    expect(error.message).toContain(label);
    expect(generateUserContract).not.toHaveBeenCalled();
  });

  it('lists every missing document at once', async () => {
    getUserById.mockResolvedValue({ user_id: 42, tipo_cliente: 'natural' });
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(400);
    for (const label of ['cédula (anverso)', 'cédula (reverso)', 'firma']) expect(error.message).toContain(label);
    expect(generateUserContract).not.toHaveBeenCalled();
  });

  it('requires the company e-RUT for companies', async () => {
    getUserById.mockResolvedValue({ ...fullProfile, tipo_cliente: 'empresa' });
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(400);
    expect(error.message).toContain('e-RUT');
    expect(generateUserContract).not.toHaveBeenCalled();
  });

  it.each(['new_url_e_rut_empresa', 'url_empresa_erut'])('accepts a company with %s', async (field) => {
    getUserById.mockResolvedValue({ ...fullProfile, tipo_cliente: 'empresa', [field]: 'https://m/e.pdf' });
    await expect(ClientApprovalService.approve(42)).resolves.toEqual({ url_user_contrato: contractUrl });
  });

  it.each(['', '  '])('falls back to url_empresa_erut when new_url_e_rut_empresa is blank (%j)', async (blank) => {
    getUserById.mockResolvedValue({
      ...fullProfile, tipo_cliente: 'empresa', new_url_e_rut_empresa: blank, url_empresa_erut: 'https://m/legacy.pdf',
    });
    await expect(ClientApprovalService.approve(42)).resolves.toEqual({ url_user_contrato: contractUrl });
    expect(generateUserContract).toHaveBeenCalledTimes(1);
  });

  it('answers 400 listing the e-RUT when both company e-RUT fields are blank', async () => {
    getUserById.mockResolvedValue({
      ...fullProfile, tipo_cliente: 'empresa', new_url_e_rut_empresa: ' ', url_empresa_erut: '',
    });
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(400);
    expect(error.message).toContain('e-RUT');
    expect(generateUserContract).not.toHaveBeenCalled();
  });

  it('does not ask a natural person for the e-RUT', async () => {
    await ClientApprovalService.approve(42);
    expect(generateUserContract).toHaveBeenCalledTimes(1);
  });

  it('generates the contract uploading to R2 and accepting terms', async () => {
    await expect(ClientApprovalService.approve(42)).resolves.toEqual({ url_user_contrato: contractUrl });
    const [userId, userData, options] = generateUserContract.mock.calls[0];
    expect(userId).toBe(42);
    expect(userData.terminos_aceptados).toBe(true);
    expect(options).toEqual({ uploadToR2: true, persist: 'contract-only' });
  });

  it('maps a UserContractError to 502 with its Spanish message', async () => {
    generateUserContract.mockRejectedValue(new UserContractError('upload_failed', 'No se pudo subir el contrato.'));
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(502);
    expect(error.message).toBe('No se pudo subir el contrato.');
  });

  it('maps a render failure to 500', async () => {
    generateUserContract.mockRejectedValue(new UserContractError('render_failed', 'No se pudo generar el PDF.'));
    expect((await rejection(ClientApprovalService.approve(42))).status).toBe(500);
  });

  it('does not report success when no contract URL comes back', async () => {
    generateUserContract.mockResolvedValue({ pdfBuffer: Buffer.from('x'), contractUrl: null });
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(502);
  });

  it('hides unexpected errors behind a generic Spanish message', async () => {
    generateUserContract.mockRejectedValue(new Error('db password leaked'));
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(500);
    expect(error.message).not.toContain('leaked');
  });

  it('answers 404 for an unknown user', async () => {
    getUserById.mockResolvedValue(null);
    const error = await rejection(ClientApprovalService.approve(42));
    expect(error.status).toBe(404);
    expect(generateUserContract).not.toHaveBeenCalled();
  });
});
