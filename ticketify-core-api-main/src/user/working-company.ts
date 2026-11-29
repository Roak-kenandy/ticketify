/** A real CRM id. Ooredoo-only accounts store a placeholder `ooredoo-{fmsId}`. */
export function realCrmId(id?: string | null): string {
  const value = id?.trim() ?? '';
  return value && !value.startsWith('ooredoo-') ? value : '';
}

/** Field technician who can open Medianet tickets and Ooredoo tickets on one login. */
export function canWorkBothCompanies(user: {
  crm_user_id?: string | null;
  ooredoo_user_id?: string | null;
}): boolean {
  return Boolean(realCrmId(user.crm_user_id) && user.ooredoo_user_id?.trim());
}
