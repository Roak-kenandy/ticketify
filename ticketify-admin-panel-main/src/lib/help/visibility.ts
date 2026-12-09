import { AdminAuth } from "@/lib/admin-auth";
import { canAny, isFullAccess } from "@/lib/permissions";
import { HELP_ARTICLES, type HelpArticle } from "./articles";

export function canReadArticle(article: HelpArticle): boolean {
  if (!article.audience || isFullAccess()) return true;
  const { screens, holder, storeOnly, field, admin } = article.audience;
  if (screens?.length && canAny(screens)) return true;
  if (holder && AdminAuth.isStockHolder()) return true;
  if (storeOnly && AdminAuth.canManageStore() && !AdminAuth.isStockHolder()) return true;
  if (field && canAny(["technician_app"])) return true;
  if (admin && (isFullAccess() || canAny(["users"]))) return true;
  return false;
}

export function visibleArticles(): HelpArticle[] {
  return HELP_ARTICLES.filter(canReadArticle);
}
