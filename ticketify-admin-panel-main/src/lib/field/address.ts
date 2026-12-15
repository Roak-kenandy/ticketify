type CrmAddress = {
  name?: string | null;
  address_line_1?: string | null;
  address_line_2?: string | null;
  town_city?: string | null;
  state_province_county?: string | null;
  is_primary?: boolean;
};

/** House name, street, ward, island, and atoll, in the order CRM stores them. */
export function formatCrmAddress(address?: CrmAddress | null): string {
  if (!address) return "";
  return [
    address.name,
    address.address_line_1,
    address.address_line_2,
    address.town_city,
    address.state_province_county,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
}

export function primaryCrmAddress<T extends { is_primary?: boolean }>(
  addresses?: T[] | null,
): T | null {
  if (!addresses?.length) return null;
  return addresses.find((address) => address.is_primary) ?? addresses[0];
}
