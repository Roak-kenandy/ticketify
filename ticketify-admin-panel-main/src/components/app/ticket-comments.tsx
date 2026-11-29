"use client";

import * as React from "react";
import moment from "moment";
import { Loader2, MessageSquare, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import axiosInterceptorInstance, { apiErrorMessage } from "@/lib/axios-interceptor";

export type CommentTicket = {
  id: string;
  number?: string;
  contact?: { name?: string };
  assigned_to?: { user?: { name?: string } | null };
  queue?: { name?: string };
  stage?: { name?: string };
  state?: string;
};

type Comment = {
  id: string;
  text: string;
  at?: string | null;
  author?: string | null;
};

function when(value?: string | null) {
  if (!value) return "";
  const parsed = moment(value);
  return parsed.isValid() ? parsed.format("DD MMM YYYY, h:mm A") : value;
}

/** Opens the technician's comments for one dashboard ticket. */
export function TicketCommentsButton({ ticket }: { ticket: CommentTicket }) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [comments, setComments] = React.useState<Comment[]>([]);
  const label = ticket.number ?? ticket.id;

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    axiosInterceptorInstance
      .get<{ comments: Comment[] }>(`/tickets/${encodeURIComponent(ticket.id)}/comments`)
      .then((response) => {
        if (cancelled) return;
        const list = Array.isArray(response.data?.comments) ? response.data.comments : [];
        setComments([...list].reverse());
      })
      .catch((err) => {
        if (cancelled) return;
        setComments([]);
        setError(apiErrorMessage(err, "Couldn't load the technician comments."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ticket.id]);

  const tech = ticket.assigned_to?.user?.name;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <MessageSquare className="h-4 w-4" />
        Comments
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Technician comments · #{label}</DialogTitle>
            <DialogDescription>
              {[ticket.contact?.name, tech].filter(Boolean).join(" · ") ||
                "What the technician has written on this ticket."}
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading comments
            </div>
          ) : error ? (
            <p className="py-4 text-sm text-destructive">{error}</p>
          ) : comments.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No comments on this ticket yet.</p>
          ) : (
            <ol className="space-y-3">
              {comments.map((item) => (
                <li key={item.id} className="rounded-lg border bg-muted/30 px-3 py-2.5">
                  <div className="mb-1 flex items-start justify-between gap-3 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{item.author || "Technician"}</span>
                    <span className="shrink-0">{when(item.at)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm">{item.text || "—"}</p>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ticketMatchesSearch(ticket: CommentTicket, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    ticket.number,
    ticket.id,
    ticket.contact?.name,
    ticket.assigned_to?.user?.name,
    ticket.queue?.name,
    ticket.stage?.name,
    ticket.state,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export function TicketSearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative w-full sm:w-64">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search ticket, customer, technician"
        aria-label="Search tickets"
        className="h-9 pl-8"
      />
    </div>
  );
}
