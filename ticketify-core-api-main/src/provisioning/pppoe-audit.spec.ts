import {
  PPPOE_CONFIRMATION,
  describePppoeSubmission,
} from './provisioning.service';

const fms = {
  fromFms: true,
  fmsUsername: '40108383',
  fmsPassword: 'secret-pass',
};

describe('describePppoeSubmission', () => {
  it('keeps an unchanged Ooredoo username and password as fetched', () => {
    expect(
      describePppoeSubmission({
        ...fms,
        username: '40108383',
        password: 'secret-pass',
        confirmed: false,
      }),
    ).toMatchObject({
      source: 'OOREDOO',
      usernameFromOoredoo: '40108383',
      passwordChanged: false,
      confirmation: null,
      error: null,
    });
  });

  it('rejects a changed username until the technician confirms', () => {
    const decision = describePppoeSubmission({
      ...fms,
      username: '4703276',
      password: 'secret-pass',
      confirmed: false,
    });
    expect(decision.error).toBeTruthy();
    expect(decision.confirmation).toBeNull();
    expect(decision.passwordChanged).toBe(false);
  });

  it('records the confirmation and the username change without the password', () => {
    const decision = describePppoeSubmission({
      ...fms,
      username: '4703276',
      password: 'other-pass',
      confirmed: true,
    });
    expect(decision).toEqual({
      source: 'MODIFIED',
      usernameFromOoredoo: '40108383',
      passwordChanged: true,
      confirmation: PPPOE_CONFIRMATION,
      error: null,
    });
    expect(JSON.stringify(decision)).not.toContain('other-pass');
    expect(JSON.stringify(decision)).not.toContain('secret-pass');
  });

  it('treats a typed username as entered when Ooredoo had no credentials', () => {
    expect(
      describePppoeSubmission({
        fromFms: false,
        fmsUsername: 'mn06450731',
        fmsPassword: null,
        username: 'mn06450731',
        password: 'secret-pass',
        confirmed: false,
      }).source,
    ).toBe('ENTERED');
  });
});
