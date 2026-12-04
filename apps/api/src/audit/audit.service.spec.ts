import type { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';

describe('AuditService', () => {
  const create = jest.fn();
  const svc = new AuditService({ auditLog: { create } } as unknown as PrismaService);

  it('writes entries, truncating long IPs and defaulting nullable fields', async () => {
    create.mockResolvedValue({});
    await svc.log({ action: 'X', ip: '1'.repeat(100) });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'X', actorId: null, ip: '1'.repeat(64) }),
    });
  });

  it('uses the transaction client when given', async () => {
    const txCreate = jest.fn().mockResolvedValue({});
    await svc.log({ action: 'Y' }, { auditLog: { create: txCreate } } as never);
    expect(txCreate).toHaveBeenCalled();
  });

  it('never throws when the write fails', async () => {
    create.mockRejectedValue(new Error('db down'));
    const spy = jest
      .spyOn((svc as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation();
    await expect(svc.log({ action: 'Z' })).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
  });
});
