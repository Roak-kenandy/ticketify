import { ConflictException } from '@nestjs/common';
import { UserService } from './user.service';
import { ACCESS } from 'src/auth/access/access.fixtures';

const actor = { id: 'admin-1', access: ACCESS.admin };

const account = {
  id: 'sup-1',
  email: 'supervisor@medianet.mv',
  name: 'Supervisor',
  phone: '9451335',
  role_id: 'role-sup',
  is_active: true,
  role: { id: 'role-sup', full_access: false },
  permissions: [],
};

function build(taken: { id: string } | null = null) {
  const updates: Record<string, unknown>[] = [];
  const prisma = {
    user: {
      findUnique: jest.fn(async () => account),
      findFirst: jest.fn(async () => taken),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        return { ...account, ...data };
      }),
    },
    role: {
      findFirst: jest.fn(async () => ({ id: 'role-sup', full_access: false, permissions: [] })),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<void>) =>
      fn({
        user: { update: prisma.user.update },
        userPermission: { deleteMany: jest.fn(), createMany: jest.fn() },
      }),
    ),
  };
  const service = new UserService(prisma as never, { createUserLog: jest.fn() } as never, {} as never, {} as never);
  jest.spyOn(service, 'getUserById').mockResolvedValue({ id: account.id } as never);
  return { service, updates, prisma };
}

describe('UserService.updateUser', () => {
  it('saves a new name, email and phone', async () => {
    const { service, updates } = build();

    await service.updateUser(
      account.id,
      { name: ' Ali Supervisor ', email: 'Ali@Medianet.mv', phone: '9451336' },
      actor,
    );

    expect(updates[0]).toEqual({
      name: 'Ali Supervisor',
      email: 'ali@medianet.mv',
      phone: '9451336',
      role_id: 'role-sup',
    });
  });

  it('refuses an email another account already uses', async () => {
    const { service } = build({ id: 'other' });

    await expect(
      service.updateUser(account.id, { email: 'taken@medianet.mv' }, actor),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
