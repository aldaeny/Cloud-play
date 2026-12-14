/* eslint-disable @typescript-eslint/no-explicit-any */
import { IptvAccountService } from './iptv-account.service';
import * as argon2 from 'argon2';

describe('IptvAccountService', () => {
  const prisma: any = {
    iPTVAccount: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn() },
    iPTVConnection: { count: jest.fn(), create: jest.fn(), deleteMany: jest.fn(), updateMany: jest.fn() },
  };
  let svc: IptvAccountService;

  beforeEach(() => { jest.clearAllMocks(); svc = new IptvAccountService(prisma); });

  it('creates an account with an argon2id hash and never stores plaintext', async () => {
    prisma.iPTVAccount.create.mockImplementation(async ({ data }) => ({ ...data, id: 'acc-1' }));
    const acc = await svc.create('t-1', { username: 'bob', password: 'secret123', maxConnections: 3 });
    const stored = prisma.iPTVAccount.create.mock.calls[0][0].data;
    expect(stored.passwordHash).not.toBe('secret123');
    expect(await argon2.verify(stored.passwordHash, 'secret123')).toBe(true);
    expect(acc.username).toBe('bob');
    expect(acc.maxConnections).toBe(3);
  });

  it('rejects short usernames and passwords', async () => {
    await expect(svc.create('t-1', { username: 'ab', password: 'longenough' })).rejects.toThrow('INVALID_USERNAME');
    await expect(svc.create('t-1', { username: 'validuser', password: '123' })).rejects.toThrow('PASSWORD_TOO_SHORT');
  });

  it('authenticates with valid credentials', async () => {
    const hash = await argon2.hash('secret123', { type: argon2.argon2id });
    prisma.iPTVAccount.findFirst.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', username: 'bob', status: 'active', maxConnections: 2, expiresAt: null, passwordHash: hash });
    const acc = await svc.authenticate('bob', 'secret123');
    expect(acc?.id).toBe('acc-1');
    expect(acc?.tenantId).toBe('t-1');
  });

  it('rejects wrong password', async () => {
    const hash = await argon2.hash('secret123', { type: argon2.argon2id });
    prisma.iPTVAccount.findFirst.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', username: 'bob', status: 'active', maxConnections: 2, expiresAt: null, passwordHash: hash });
    expect(await svc.authenticate('bob', 'wrong')).toBeNull();
  });

  it('rejects expired accounts', async () => {
    const hash = await argon2.hash('secret123', { type: argon2.argon2id });
    prisma.iPTVAccount.findFirst.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', username: 'bob', status: 'active', maxConnections: 2, expiresAt: new Date(Date.now() - 1000), passwordHash: hash });
    expect(await svc.authenticate('bob', 'secret123')).toBeNull();
  });

  it('enforces the connection limit', async () => {
    const account = { id: 'acc-1', tenantId: 't-1', username: 'bob', status: 'active', maxConnections: 2, expiresAt: null };
    prisma.iPTVConnection.deleteMany.mockResolvedValue({ count: 0 });
    prisma.iPTVConnection.count.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    prisma.iPTVConnection.create.mockImplementation(async ({ data }) => ({ ...data }));
    // under limit → returns the generated connection id
    const connId = await svc.registerConnection(account as any);
    expect(connId).toBeTruthy();
    expect(prisma.iPTVConnection.create.mock.calls[0][0].data.id).toBe(connId);
    // at limit → returns null
    expect(await svc.registerConnection(account as any)).toBeNull();
  });

  it('authenticateById re-checks status (fail-closed for revoked rights)', async () => {
    prisma.iPTVAccount.findUnique.mockResolvedValue({ id: 'acc-1', tenantId: 't-1', username: 'bob', status: 'disabled', maxConnections: 2, expiresAt: null });
    expect(await svc.authenticateById('acc-1')).toBeNull();
  });

  it('accountStatus maps to Xtream strings', () => {
    const active = { id: 'a', tenantId: 't', username: 'u', status: 'active', maxConnections: 1, expiresAt: null };
    expect(svc.accountStatus(active as any)).toBe('Active');
    const expired = { ...active, expiresAt: new Date(Date.now() - 1000) };
    expect(svc.accountStatus(expired as any)).toBe('Banned');
  });
});
