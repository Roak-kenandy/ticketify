import { suggestedTerminalNodeName } from './terminal-node-name';

describe('suggestedTerminalNodeName', () => {
  it('uses the Medianet device code', () => {
    expect(
      suggestedTerminalNodeName({
        source: 'MEDIANET',
        customerName: 'Aisha Ahmed',
        deviceCodes: ['746700', '746701'],
      }),
    ).toBe('746700');
  });

  it('uses the Ooredoo account number', () => {
    expect(
      suggestedTerminalNodeName({
        source: 'OOREDOO',
        customerName: 'Ahmed Arif',
        accountNumber: '40067957',
        deviceCodes: ['746700'],
      }),
    ).toBe('40067957');
  });

  it('falls back to the customer name when the code or account is missing', () => {
    expect(
      suggestedTerminalNodeName({
        source: 'MEDIANET',
        customerName: 'Aisha Ahmed',
        deviceCodes: [],
      }),
    ).toBe('Aisha Ahmed');
    expect(
      suggestedTerminalNodeName({
        source: 'OOREDOO',
        customerName: 'Ahmed Arif',
        accountNumber: null,
      }),
    ).toBe('Ahmed Arif');
  });
});
