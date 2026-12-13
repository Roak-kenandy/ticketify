"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  Calendar,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  Shield,
  UserCheck,
  UserX,
} from "lucide-react";
import { AdminAPI } from "@/lib/admin-api";
import { initials } from "@/lib/access";
import { AccessLevel, Role, ScreenDef, UserProfile } from "@/types/admin";
import { can, isFullAccess, type Screen } from "@/lib/permissions";
import {
  ScreenAccessEditor,
  toLevelMap,
  toOverrides,
  type LevelMap,
} from "@/components/admin/screen-access";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/empty-state";
import { passwordPolicyError } from "@/lib/password-policy";

type Detail = {
  icon: typeof Mail;
  label: string;
  value: string;
  mono?: boolean;
};

function DetailItem({ item }: { item: Detail }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <item.icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
        <dd
          className={
            item.mono ? "flex items-center gap-1 break-all font-mono text-xs" : "truncate text-sm font-medium"
          }
        >
          {item.value}
          {item.mono && item.value !== "—" && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(item.value);
                toast.success("Copied");
              }}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={`Copy ${item.label}`}
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          )}
        </dd>
      </div>
    </div>
  );
}

function ProfileFields({ user, onSaved }: { user: UserProfile; onSaved: () => Promise<void> }) {
  const [name, setName] = React.useState(user.name ?? "");
  const [email, setEmail] = React.useState(user.email);
  const [phone, setPhone] = React.useState(user.phone ?? "");
  const [crmId, setCrmId] = React.useState(user.crm_user_id?.startsWith("ooredoo-") ? "" : user.crm_user_id ?? "");
  const [fmsId, setFmsId] = React.useState(user.ooredoo_user_id ?? "");
  const [teams, setTeams] = React.useState<{ id: string; label: string }[]>([]);
  const [teamId, setTeamId] = React.useState("");
  const [crmUsers, setCrmUsers] = React.useState<{ id: string; label: string }[]>([]);
  const [fmsUsers, setFmsUsers] = React.useState<{ id: string; label: string }[]>([]);
  const [linkedCrm, setLinkedCrm] = React.useState<{
    id: string;
    label: string;
    team_id: string | null;
    team_label: string | null;
  } | null>(null);
  const [linkedFms, setLinkedFms] = React.useState<{ id: string; label: string } | null>(null);
  const [crmLoading, setCrmLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setName(user.name ?? "");
    setEmail(user.email);
    setPhone(user.phone ?? "");
    setCrmId(user.crm_user_id?.startsWith("ooredoo-") ? "" : user.crm_user_id ?? "");
    setFmsId(user.ooredoo_user_id ?? "");
  }, [user]);

  React.useEffect(() => {
    AdminAPI.getCrmTeams()
      .then((data) => setTeams(data.items ?? []))
      .catch(() => setTeams([]));
    AdminAPI.getFmsUsers()
      .then((data) => setFmsUsers(data.items ?? []))
      .catch(() => setFmsUsers([]));
    const crm = user.crm_user_id?.startsWith("ooredoo-") ? "" : user.crm_user_id ?? "";
    const fms = user.ooredoo_user_id ?? "";
    if (!crm && !fms) return;
    let cancelled = false;
    AdminAPI.getLinkedAccount({ crm_user_id: crm, ooredoo_user_id: fms })
      .then((data) => {
        if (cancelled) return;
        setLinkedCrm(data.crm);
        setLinkedFms(data.fms);
        if (data.crm?.team_id) {
          setTeamId((current) => current || data.crm?.team_id || "");
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user.crm_user_id, user.ooredoo_user_id]);

  React.useEffect(() => {
    if (!teamId) {
      setCrmUsers([]);
      return;
    }
    let cancelled = false;
    setCrmLoading(true);
    AdminAPI.getCrmUsers(teamId)
      .then((data) => {
        if (!cancelled) setCrmUsers(data.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setCrmUsers([]);
      })
      .finally(() => {
        if (!cancelled) setCrmLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  const savedCrm = user.crm_user_id?.startsWith("ooredoo-") ? "" : user.crm_user_id ?? "";
  const dirty =
    name.trim() !== (user.name ?? "") ||
    email.trim().toLowerCase() !== user.email.toLowerCase() ||
    phone.trim() !== (user.phone ?? "") ||
    crmId.trim() !== savedCrm ||
    fmsId.trim() !== (user.ooredoo_user_id ?? "");
  const teamOptions =
    teamId && linkedCrm?.team_label && !teams.some((item) => item.id === teamId)
      ? [{ id: teamId, label: linkedCrm.team_label }, ...teams]
      : teams;
  const crmOptions =
    linkedCrm && !crmUsers.some((item) => item.id === linkedCrm.id)
      ? [{ id: linkedCrm.id, label: linkedCrm.label }, ...crmUsers]
      : crmUsers;
  const knownFms =
    linkedFms && linkedFms.id === fmsId
      ? linkedFms
      : fmsId
        ? { id: fmsId, label: `FMS user ${fmsId}` }
        : null;
  const fmsOptions =
    knownFms && !fmsUsers.some((item) => item.id === knownFms.id)
      ? [knownFms, ...fmsUsers]
      : fmsUsers;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      toast.error("Enter a name");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      toast.error("Enter a valid email");
      return;
    }
    if (phone.trim() && !/^\+?[0-9 ]{6,20}$/.test(phone.trim())) {
      toast.error("Enter a valid phone number");
      return;
    }
    setSaving(true);
    try {
      await AdminAPI.updateUser(user.id, {
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        ...(crmId.trim() ? { crm_user_id: crmId.trim() } : {}),
        ooredoo_user_id: fmsId.trim(),
      });
      toast.success("Profile updated");
      await onSaved();
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(", ") : typeof message === "string" ? message : "Couldn't update the profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="profile-name">Name</Label>
        <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="profile-email">Email</Label>
        <Input
          id="profile-email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          maxLength={160}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="profile-phone">Phone</Label>
        <Input id="profile-phone" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={20} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="profile-crm-team">CRM team</Label>
        <Select value={teamId || undefined} onValueChange={setTeamId}>
          <SelectTrigger id="profile-crm-team">
            <SelectValue placeholder={savedCrm ? "Loading the linked team…" : "Add a CRM user"} />
          </SelectTrigger>
          <SelectContent>
            {teamOptions.map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {linkedCrm ? (
          <p className="text-xs text-muted-foreground">Linked CRM user {linkedCrm.label}</p>
        ) : savedCrm ? (
          <p className="text-xs text-muted-foreground">Linked CRM user {savedCrm}</p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="profile-crm">CRM user</Label>
        <Select
          value={crmOptions.some((item) => item.id === crmId) ? crmId : undefined}
          onValueChange={setCrmId}
          disabled={crmOptions.length === 0 || (crmLoading && crmOptions.length === 0)}
        >
          <SelectTrigger id="profile-crm">
            <SelectValue placeholder={crmLoading && crmOptions.length === 0 ? "Loading…" : "Choose CRM user"} />
          </SelectTrigger>
          <SelectContent>
            {crmOptions.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="profile-fms">FMS user</Label>
        <Select value={fmsId || "none"} onValueChange={(value) => setFmsId(value === "none" ? "" : value)}>
          <SelectTrigger id="profile-fms">
            <SelectValue placeholder="Add an FMS user" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not linked</SelectItem>
            {fmsOptions.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.label.includes(item.id) ? item.label : `${item.label} (${item.id})`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          Link both a CRM user and an FMS user when this technician works Medianet and Ooredoo.
        </p>
      </div>
      <div className="flex items-center justify-end gap-3 sm:col-span-2">
        {!dirty ? (
          <p className="text-xs text-muted-foreground">Change a field, then save.</p>
        ) : null}
        <Button type="submit" disabled={saving || !dirty}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save profile
        </Button>
      </div>
    </form>
  );
}

function formatDateTime(value?: string) {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function UserProfilePage() {
  const params = useParams();
  const userId = params.id as string;

  const [user, setUser] = React.useState<UserProfile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [resetOpen, setResetOpen] = React.useState(false);
  const [statusSaving, setStatusSaving] = React.useState(false);
  const [canEdit, setCanEdit] = React.useState(false);
  const [canDeactivate, setCanDeactivate] = React.useState(false);
  const [fullViewer, setFullViewer] = React.useState(false);

  React.useEffect(() => {
    const sync = () => {
      setCanEdit(can("users", "EDIT"));
      setCanDeactivate(can("users", "DELETE"));
      setFullViewer(isFullAccess());
    };
    sync();
    window.addEventListener("ticketify-access", sync);
    return () => window.removeEventListener("ticketify-access", sync);
  }, []);

  const load = React.useCallback(async () => {
    try {
      setUser(await AdminAPI.getUserById(userId));
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  React.useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  async function toggleStatus() {
    if (!user) return;
    setStatusSaving(true);
    try {
      await AdminAPI.toggleUserStatus(user.id);
      toast.success(`${user.name} is now ${user.is_active ? "inactive" : "active"}`);
      await load();
    } catch {
      toast.error("Couldn't update the status");
    } finally {
      setStatusSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-64 rounded-xl lg:col-span-2" />
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <Card>
        <EmptyState
          variant="no-results"
          title="User not found"
          description="This account may have been deleted, or the link is wrong."
          action={
            <Button asChild>
              <Link href="/admin/users">Back to users</Link>
            </Button>
          }
        />
      </Card>
    );
  }

  // Full-access accounts can only be managed by full-access admins.
  const manageable = fullViewer || !user.role?.full_access;

  const details = [
    { icon: Mail, label: "Email", value: user.email },
    { icon: Phone, label: "Phone", value: user.phone || "—" },
    { icon: Shield, label: "Role", value: user.role?.name ?? "—" },
    { icon: Calendar, label: "Created", value: formatDateTime(user.created_at) },
    { icon: Clock, label: "Last sign-in", value: formatDateTime(user.last_login) },
    {
      icon: Hash,
      label: "Ticket platform",
      value: user.source === "OOREDOO" ? "Ooredoo (FMS)" : "Medianet (CRM)",
    },
    {
      icon: Hash,
      label: user.source === "OOREDOO" ? "Ooredoo user ID" : "CRM user ID",
      value:
        user.source === "OOREDOO"
          ? user.ooredoo_user_id || "—"
          : user.crm_user_id || "—",
      mono: true,
    },
  ];

  const timeline = [
    { label: "Account created", at: user.created_at, tone: "bg-success" },
    user.last_login ? { label: "Last sign-in", at: user.last_login, tone: "bg-info" } : null,
    { label: "Profile updated", at: user.updated_at, tone: "bg-muted-foreground" },
  ].filter(Boolean) as { label: string; at: string; tone: string }[];

  return (
    <>
      <PageHeader backHref="/admin/users" backLabel="Users" title="User profile" />

      <Card className="mb-6">
        <CardContent className="flex flex-col gap-5 p-6 sm:flex-row sm:items-center">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xl font-semibold text-primary">
            {initials(user.name)}
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 className="truncate text-xl font-semibold">{user.name}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="brand">{user.role?.name}</Badge>
              <Badge dot variant={user.is_active ? "success" : "outline"}>
                {user.is_active ? "Active" : "Inactive"}
              </Badge>
              <span className="truncate text-sm text-muted-foreground">{user.email}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && manageable && (
              <Button variant="outline" onClick={() => setResetOpen(true)}>
                <KeyRound className="h-4 w-4" />
                Reset password
              </Button>
            )}
            {canDeactivate && manageable && (
            <Button
              variant={user.is_active ? "outline" : "default"}
              onClick={toggleStatus}
              disabled={statusSaving}
            >
              {statusSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : user.is_active ? (
                <UserX className="h-4 w-4" />
              ) : (
                <UserCheck className="h-4 w-4" />
              )}
              {user.is_active ? "Deactivate" : "Activate"}
            </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {canEdit && manageable ? (
              <ProfileFields user={user} onSaved={load} />
            ) : (
              <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                {details
                  .filter((item) => item.label === "Email" || item.label === "Phone")
                  .map((item) => (
                    <DetailItem key={item.label} item={item} />
                  ))}
              </dl>
            )}
            <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
              {details
                .filter((item) =>
                  canEdit && manageable
                    ? !["Email", "Phone", "Ticket platform"].includes(item.label) && !item.label.endsWith("user ID")
                    : item.label !== "Email" && item.label !== "Phone",
                )
                .map((item) => (
                  <DetailItem key={item.label} item={item} />
                ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Account timeline</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-4 sm:grid-cols-3">
              {timeline.map((item) => (
                <li key={item.label} className="min-w-0">
                  <p className="text-sm font-medium">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{formatDateTime(item.at)}</p>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>

      <AccessCard user={user} editable={canEdit && manageable} fullViewer={fullViewer} onSaved={load} />

      <ResetPasswordDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        userId={user.id}
        userName={user.name}
      />
    </>
  );
}

function AccessCard({
  user,
  editable,
  fullViewer,
  onSaved,
}: {
  user: UserProfile;
  editable: boolean;
  fullViewer: boolean;
  onSaved: () => Promise<void>;
}) {
  const [roles, setRoles] = React.useState<Role[]>([]);
  const [screens, setScreens] = React.useState<ScreenDef[]>([]);
  const [roleId, setRoleId] = React.useState(user.role_id);
  const [levels, setLevels] = React.useState<LevelMap>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    Promise.all([AdminAPI.getAllRoles(), AdminAPI.getScreens()])
      .then(([list, catalogue]) => {
        setRoles(list);
        setScreens(catalogue.screens);
      })
      .catch(() => toast.error("Couldn't load roles."));
  }, []);

  const savedLevels = React.useMemo(
    () => ({ ...toLevelMap(user.role?.permissions), ...toLevelMap(user.permissions) }),
    [user],
  );

  React.useEffect(() => {
    setRoleId(user.role_id);
    setLevels(savedLevels);
  }, [user.role_id, savedLevels]);

  const role = roles.find((item) => item.id === roleId);
  const baseline = toLevelMap(role?.permissions);
  const choices = roles.filter((item) => fullViewer || !item.full_access || item.id === user.role_id);
  const dirty =
    roleId !== user.role_id || JSON.stringify(levels) !== JSON.stringify(savedLevels);

  function changeRole(next: string) {
    setRoleId(next);
    setLevels(toLevelMap(roles.find((item) => item.id === next)?.permissions));
  }

  function setLevel(screen: Screen, level: AccessLevel) {
    setLevels((prev) => ({ ...prev, [screen]: level }));
  }

  async function save() {
    setSaving(true);
    try {
      await AdminAPI.updateUser(user.id, {
        role_id: roleId,
        permissions: toOverrides(levels, baseline),
      });
      toast.success(`Access updated for ${user.name}`);
      await onSaved();
    } catch (err: any) {
      const message = err.response?.data?.message;
      toast.error(Array.isArray(message) ? message.join(", ") : message || "Couldn't update access.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between sm:space-y-0">
        <div className="space-y-1">
          <CardTitle>Role &amp; screen access</CardTitle>
          <p className="text-sm text-muted-foreground">
            {role?.full_access
              ? "Full access to every screen."
              : "Starts from the role. Changes here apply to this person only."}
          </p>
        </div>
        <div className="w-full sm:w-56">
          <Label htmlFor="user-role" className="sr-only">
            Role
          </Label>
          <Select value={roleId} onValueChange={changeRole} disabled={!editable || !roles.length}>
            <SelectTrigger id="user-role" aria-label="Role">
              <SelectValue placeholder={user.role?.name ?? "Role"} />
            </SelectTrigger>
            <SelectContent>
              {choices.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      {!role?.full_access && (
        <CardContent>
          {screens.length && role ? (
            <ScreenAccessEditor
              screens={screens}
              levels={levels}
              baseline={baseline}
              onChange={setLevel}
              disabled={!editable}
            />
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
        </CardContent>
      )}
      {editable && dirty && (
        <CardContent className="flex justify-end gap-2 border-t pt-4">
          <Button
            variant="outline"
            onClick={() => {
              setRoleId(user.role_id);
              setLevels(savedLevels);
            }}
            disabled={saving}
          >
            Discard
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save access
          </Button>
        </CardContent>
      )}
    </Card>
  );
}

function ResetPasswordDialog({
  open,
  onOpenChange,
  userId,
  userName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  userName: string;
}) {
  const [password, setPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!open) {
      setPassword("");
      setShow(false);
      setError("");
    }
  }, [open]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const policyError = passwordPolicyError(password);
    if (policyError) {
      setError(policyError);
      return;
    }
    setSaving(true);
    try {
      await AdminAPI.resetPassword({ user_id: userId, new_password: password });
      toast.success(`Password updated for ${userName}`);
      onOpenChange(false);
    } catch (err: any) {
      setError(err.response?.data?.message || "Couldn't reset the password.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              Set a new password for {userName}. They&apos;ll use it the next time they sign in.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="new-password">New password</Label>
            <div className="relative">
              <Input
                id="new-password"
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError("");
                }}
                autoComplete="new-password"
                autoFocus
                className="pr-10"
                aria-invalid={Boolean(error)}
              />
              <button
                type="button"
                onClick={() => setShow((value) => !value)}
                aria-label={show ? "Hide password" : "Show password"}
                className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className={error ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
              {error || "At least 6 characters."}
            </p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !password}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Update password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
