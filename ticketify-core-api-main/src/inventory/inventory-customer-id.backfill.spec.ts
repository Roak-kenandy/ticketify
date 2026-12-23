import { newestTicketsFirst } from './inventory-customer-id.backfill';

describe('newestTicketsFirst', () => {
  it('orders each ticket by its latest consumption line', () => {
    const order = newestTicketsFirst([
      { crm_ticket_id: 'old', posted_at: new Date('2026-12-01T00:00:00Z') },
      { crm_ticket_id: 'new', posted_at: new Date('2026-12-23T06:00:00Z') },
      { crm_ticket_id: 'old', posted_at: new Date('2026-12-20T00:00:00Z') },
      { crm_ticket_id: 'mid', posted_at: new Date('2026-12-22T00:00:00Z') },
    ]);
    expect(order).toEqual(['new', 'mid', 'old']);
  });
});