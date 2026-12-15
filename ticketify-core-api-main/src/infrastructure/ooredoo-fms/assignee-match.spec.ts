import { assigneeMatches } from './ooredoo-fms.client';

describe('assigneeMatches', () => {
  it('accepts the FMS work email when the mPro login is different', () => {
    expect(
      assigneeMatches('abdulla.hameed@medianet.com.mv', [
        'a.hameed0709@gmail.com',
        'abdulla.hameed@medianet.com.mv',
      ]),
    ).toBe(true);
  });

  it('rejects a ticket assigned to someone else', () => {
    expect(
      assigneeMatches('lm@medianet.mv', [
        'a.hameed0709@gmail.com',
        'abdulla.hameed@medianet.com.mv',
      ]),
    ).toBe(false);
  });
});
