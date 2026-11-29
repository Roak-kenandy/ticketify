import { canWorkBothCompanies, realCrmId } from './working-company';

describe('working company', () => {
  it('treats an ooredoo placeholder as not a CRM id', () => {
    expect(realCrmId('ooredoo-212')).toBe('');
    expect(realCrmId('a75ca880-2f80-4a9d-9c28-fba8338bcb6d')).toBe(
      'a75ca880-2f80-4a9d-9c28-fba8338bcb6d',
    );
  });

  it('allows a switch only when both company ids are present', () => {
    expect(canWorkBothCompanies({ crm_user_id: 'crm-user-1', ooredoo_user_id: '212' })).toBe(true);
    expect(canWorkBothCompanies({ crm_user_id: 'ooredoo-212', ooredoo_user_id: '212' })).toBe(false);
    expect(canWorkBothCompanies({ crm_user_id: 'crm-user-1', ooredoo_user_id: null })).toBe(false);
  });
});
