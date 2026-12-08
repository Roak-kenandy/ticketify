import { BadRequestException } from '@nestjs/common';
import { DummyIncaClient } from 'src/infrastructure/inca/dummy-inca.client';
import { PPPOE_CONFIRMATION, ProvisioningService } from './provisioning.service';

const FMS_USER = '40108383';
const FMS_PASSWORD = 'secret-pass';

function harness(contactId: string) {
  const inca = new DummyIncaClient({ latencyMs: 0, offline: false });
  const steps: { message: string }[] = [];
  const txns = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const prisma = {
    user: {
      findUnique: async () => ({
        name: 'Aisha Ahmed',
        email: 'aisha@example.test',
      }),
      findMany: async () => [
        { id: 'user-1', name: 'Aisha Ahmed', email: 'aisha@example.test' },
      ],
    },
    provisioningTransaction: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `txn-${++seq}`,
          attempts: 1,
          status: 'VALIDATING',
          result: null,
          failed_stage: null,
          error_message: null,
          old_ont_serial: null,
          installs_ont: false,
          started_at: new Date(),
          finished_at: null,
          updated_at: new Date(),
          ...data,
        };
        txns.set(row.id as string, row);
        return row;
      },
      findUnique: async ({
        where,
        include,
      }: {
        where: { id: string };
        include?: { steps?: unknown };
      }) => {
        const row = txns.get(where.id);
        if (!row) return null;
        return include?.steps
          ? { ...row, steps: steps.filter((step) => step['transaction_id'] === row.id) }
          : row;
      },
      findUniqueOrThrow: async (args: {
        where: { id: string };
        include?: { steps?: unknown };
      }) => {
        const row = await prisma.provisioningTransaction.findUnique(args);
        if (!row) throw new Error('missing transaction');
        return row;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const row = txns.get(where.id);
        if (!row) throw new Error('missing transaction');
        Object.assign(row, data);
        return row;
      },
    },
    provisioningStep: {
      create: async ({ data }: { data: { message: string } }) => {
        const step = { id: `step-${++seq}`, created_at: new Date(), ...data };
        steps.push(step);
        return step;
      },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  const service = new ProvisioningService(
    prisma as never,
    { log: async () => undefined } as never,
    {} as never,
    {
      get: async () => ({
        crm_ticket_id: '178184',
        sr_number: '06450731',
        customer_name: 'Test Customer',
        customer_phone: '9607000000',
        contact_id: contactId,
        service_type: 'New Connection',
        category: 'new_connections',
        department: null,
        area: "Male'",
        address: 'Majeedhee Magu',
        assigned_crm_user_id: 'tech-crm',
        state: 'IN_PROGRESS',
        source: 'OOREDOO',
      }),
    } as never,
    { isInventoryTeam: () => false, holdsSerial: async () => true } as never,
    {
      get: (key: string) =>
        (
          {
            INCA_TODO_TIMEOUT_MS: '1000',
            INCA_TODO_POLL_MS: '1',
            INCA_OPTICAL_TIMEOUT_MS: '1000',
            PROVISIONING_SIGNAL_REQUIRED_FOR: '',
          } as Record<string, string>
        )[key],
    } as never,
    { log: () => undefined, warn: () => undefined, error: () => undefined } as never,
    inca,
    {} as never,
    { postLater: () => undefined } as never,
    { fieldPppoe: async () => ({ username: FMS_USER, password: FMS_PASSWORD }) } as never,
  );
  return { service, prisma, steps, txns, inca };
}

const actor = { id: 'user-1', crm_user_id: 'tech-crm' };

async function startBody(inca: DummyIncaClient, serial: string, username: string, confirmed?: boolean) {
  const detected = await inca.detectOnOlt(serial);
  const areas = await inca.serviceAreas();
  const packages = await inca.packages();
  return {
    action: 'NEW_CONNECTION' as const,
    ont_serial: serial,
    service_area: areas[0]?.label,
    device_type: detected?.device_type,
    package: packages[0]?.label,
    pppoe_username: username,
    pppoe_password: FMS_PASSWORD,
    pppoe_confirmed: confirmed,
    confirmed_olt_id: detected?.olt_id,
    confirmed_pon: detected?.pon ?? undefined,
    terminal_node: {
      name: 'Test Customer',
      client_identity: 'TESTID100',
      client_name: 'Test Customer',
      number: '12',
      city_id: '46',
      street_id: '4000',
    },
  };
}

async function settle(steps: { message: string }[], needle: string) {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    if (steps.some((step) => step.message.includes(needle))) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for "${needle}". Steps: ${steps.map((step) => step.message).join(' | ')}`);
}

describe('PPPoE confirmation on a provisioning run', () => {
  it('refuses a changed username until the technician confirms, then records who changed it', async () => {
    const blocked = harness('contact-block');
    await expect(
      blocked.service.start(
        '178184',
        actor,
        await startBody(blocked.inca, 'HWTCOOREDOO11', '4703276', false),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(blocked.txns.size).toBe(0);

    const changed = harness('contact-changed');
    const username = '4703276';
    await changed.service.start(
      '178184',
      actor,
      await startBody(changed.inca, 'HWTCOOREDOO12', username, true),
    );
    const submitted = [...changed.txns.values()][0].submitted as Record<string, unknown>;
    expect(submitted.pppoe_source).toBe('MODIFIED');
    expect(submitted.pppoe_username).toBe(username);
    expect(submitted.pppoe_username_from_ooredoo).toBe(FMS_USER);
    expect(submitted.pppoe_password_changed).toBe(false);
    expect(submitted.pppoe_confirmation).toBe(PPPOE_CONFIRMATION);
    expect(submitted.pppoe_modified_by).toBe('Aisha Ahmed');
    expect(submitted.pppoe_password).toBeUndefined();
    expect(JSON.stringify(submitted)).not.toContain(FMS_PASSWORD);

    await settle(changed.steps, 'modified by Aisha Ahmed');
    const line = changed.steps.find((step) => step.message.includes('modified by Aisha Ahmed'));
    expect(line?.message).toContain(`Username changed from ${FMS_USER} to ${username}`);
    expect(line?.message).toContain('Password unchanged');
    expect(line?.message).toContain(PPPOE_CONFIRMATION);
    expect(changed.steps.map((step) => step.message).join('\n')).not.toContain(FMS_PASSWORD);

    const same = harness('contact-same');
    await same.service.start(
      '178184',
      actor,
      await startBody(same.inca, 'HWTCOOREDOO13', FMS_USER),
    );
    const kept = [...same.txns.values()][0].submitted as Record<string, unknown>;
    expect(kept.pppoe_source).toBe('OOREDOO');
    expect(kept.pppoe_confirmation).toBeNull();
    await settle(same.steps, 'fetched from Ooredoo');
  });
});
