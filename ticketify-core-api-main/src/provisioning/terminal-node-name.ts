/** Terminal Node name on registration: Medianet device code, Ooredoo account number. */
export function suggestedTerminalNodeName(input: {
  source?: 'MEDIANET' | 'OOREDOO' | null;
  customerName?: string | null;
  accountNumber?: string | null;
  deviceCodes?: string[] | null;
}): string {
  if (input.source === 'OOREDOO') {
    return input.accountNumber?.trim() || input.customerName?.trim() || '';
  }
  const code = input.deviceCodes?.map((value) => value.trim()).find(Boolean);
  return code || input.customerName?.trim() || '';
}
