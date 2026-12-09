"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Printer, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HELP_CATEGORIES, articleText, type HelpArticle, type HelpBlock } from "@/lib/help/articles";
import { visibleArticles } from "@/lib/help/visibility";
import { cn } from "@/lib/utils";

const FEEDBACK_KEY = "mpro.help.feedback";

export function HelpCenter({ basePath }: { basePath: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [ready, setReady] = React.useState(false);
  const articles = React.useMemo(() => (ready ? visibleArticles() : []), [ready]);
  React.useEffect(() => setReady(true), []);
  const requested = params.get("article");
  const current = articles.find((article) => article.slug === requested) ?? articles[0];
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  const needle = query.trim().toLowerCase();
  const matches = needle ? articles.filter((article) => articleText(article).includes(needle)) : articles;
  const index = current ? articles.findIndex((article) => article.slug === current.slug) : -1;
  const previous = index > 0 ? articles[index - 1] : null;
  const next = index >= 0 && index < articles.length - 1 ? articles[index + 1] : null;

  function openArticle(slug: string) {
    router.push(`${basePath}?article=${slug}`);
  }

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col lg:flex-row">
      <aside className="border-b bg-card lg:w-72 lg:shrink-0 lg:border-b-0 lg:border-r print:hidden">
        <div className="sticky top-0 space-y-3 p-4">
          <div>
            <h1 className="text-lg font-semibold">Help & Documentation</h1>
            <p className="text-xs text-muted-foreground">The whole application. You only see articles for screens your role can open.</p>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search all documentation"
              aria-label="Search all documentation"
              className="pl-9"
            />
          </div>
          <nav className="max-h-[50dvh] space-y-2 overflow-y-auto lg:max-h-[calc(100dvh-10rem)]">
            {needle ? (
              matches.length ? (
                matches.map((article) => (
                  <ArticleButton key={article.slug} article={article} active={article.slug === current?.slug} onClick={() => openArticle(article.slug)} />
                ))
              ) : (
                <p className="px-2 text-sm text-muted-foreground">No articles match that search.</p>
              )
            ) : (
              HELP_CATEGORIES.map((category) => {
                const items = articles.filter((article) => article.category === category.id);
                if (!items.length) return null;
                const expanded = open[category.id] !== false;
                return (
                  <div key={category.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                      onClick={() => setOpen((state) => ({ ...state, [category.id]: !expanded }))}
                    >
                      {category.label}
                      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !expanded && "-rotate-90")} />
                    </button>
                    {expanded &&
                      items.map((article) => (
                        <ArticleButton key={article.slug} article={article} active={article.slug === current?.slug} onClick={() => openArticle(article.slug)} />
                      ))}
                  </div>
                );
              })
            )}
          </nav>
        </div>
      </aside>
      <article className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-12">
        {!ready ? (
          <p className="text-sm text-muted-foreground">Loading help…</p>
        ) : current ? (
          <div className="mx-auto max-w-3xl">
            <p className="text-xs text-muted-foreground">
              {HELP_CATEGORIES.find((category) => category.id === current.category)?.label} · Updated {current.updated}
            </p>
            <div className="mt-2 flex items-start justify-between gap-3">
              <h2 className="text-2xl font-semibold tracking-tight">{current.title}</h2>
              <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
                <Printer className="h-4 w-4" />
                Print
              </Button>
            </div>
            <p className="mt-2 text-muted-foreground">{current.summary}</p>
            <Contents blocks={current.blocks} />
            <div className="mt-6 space-y-4">
              {current.blocks.map((block, index) => (
                <Block key={index} block={block} index={index} />
              ))}
            </div>
            <Related current={current} articles={articles} onOpen={openArticle} />
            <Feedback slug={current.slug} />
            <div className="mt-8 flex justify-between gap-3 border-t pt-4 text-sm print:hidden">
              {previous ? (
                <button type="button" className="text-left hover:underline" onClick={() => openArticle(previous.slug)}>
                  <span className="block text-xs text-muted-foreground">Previous</span>
                  {previous.title}
                </button>
              ) : (
                <span />
              )}
              {next && (
                <button type="button" className="text-right hover:underline" onClick={() => openArticle(next.slug)}>
                  <span className="block text-xs text-muted-foreground">Next</span>
                  {next.title}
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground">No help articles are available for your role.</p>
        )}
      </article>
    </div>
  );
}

function ArticleButton({ article, active, onClick }: { article: HelpArticle; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "block w-full rounded-md px-2 py-1.5 text-left text-sm",
        active ? "bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {article.title}
    </button>
  );
}

function Contents({ blocks }: { blocks: HelpBlock[] }) {
  const headings = blocks.flatMap((block, index) => (block.type === "h" ? [{ index, text: block.text }] : []));
  if (headings.length < 2) return null;
  return (
    <nav className="mt-4 rounded-md border bg-muted/40 p-3 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">On this page</p>
      <ol className="mt-2 space-y-1">
        {headings.map((heading) => (
          <li key={heading.index}>
            <a href={`#help-${heading.index}`} className="hover:underline">
              {heading.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Block({ block, index }: { block: HelpBlock; index: number }) {
  if (block.type === "h") {
    return (
      <h3 id={`help-${index}`} className="pt-2 text-base font-semibold">
        {block.text}
      </h3>
    );
  }
  if (block.type === "p") return <p className="text-sm leading-6">{block.text}</p>;
  if (block.type === "steps") {
    return (
      <ol className="list-decimal space-y-1 pl-5 text-sm leading-6">
        {block.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ol>
    );
  }
  if (block.type === "list") {
    return (
      <ul className="list-disc space-y-1 pl-5 text-sm leading-6">
        {block.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  }
  return (
    <p
      className={cn(
        "rounded-md border px-3 py-2 text-sm",
        block.tone === "warning" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-sky-200 bg-sky-50 text-sky-950",
      )}
    >
      {block.text}
    </p>
  );
}

function Related({
  current,
  articles,
  onOpen,
}: {
  current: HelpArticle;
  articles: HelpArticle[];
  onOpen: (slug: string) => void;
}) {
  const related = current.related
    .map((slug) => articles.find((article) => article.slug === slug))
    .filter((article): article is HelpArticle => Boolean(article));
  if (!related.length) return null;
  return (
    <div className="mt-8">
      <h3 className="text-sm font-semibold">Related</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {related.map((article) => (
          <button key={article.slug} type="button" className="rounded-full border px-3 py-1 text-sm hover:bg-muted" onClick={() => onOpen(article.slug)}>
            {article.title}
          </button>
        ))}
      </div>
    </div>
  );
}

function Feedback({ slug }: { slug: string }) {
  const [choice, setChoice] = React.useState<string | null>(null);
  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FEEDBACK_KEY) ?? "{}") as Record<string, string>;
      setChoice(saved[slug] ?? null);
    } catch {
      setChoice(null);
    }
  }, [slug]);
  function choose(value: "yes" | "no") {
    const saved = JSON.parse(localStorage.getItem(FEEDBACK_KEY) ?? "{}") as Record<string, string>;
    saved[slug] = value;
    localStorage.setItem(FEEDBACK_KEY, JSON.stringify(saved));
    setChoice(value);
  }
  return (
    <div className="mt-8 border-t pt-4 print:hidden">
      <p className="text-sm font-medium">Was this article helpful?</p>
      {choice ? (
        <p className="mt-1 text-sm text-muted-foreground">Saved on this browser. Thank you.</p>
      ) : (
        <div className="mt-2 flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => choose("yes")}>
            Yes
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => choose("no")}>
            No
          </Button>
        </div>
      )}
    </div>
  );
}

export function HelpLink({ slug, basePath = "/help", children }: { slug: string; basePath?: string; children: React.ReactNode }) {
  return (
    <Link href={`${basePath}?article=${slug}`} className="text-sm font-medium text-primary hover:underline">
      {children}
    </Link>
  );
}
