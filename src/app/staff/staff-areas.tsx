"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { staffRoles, type Permission } from "@/features/access/model";
import { formatKampalaDate } from "@/lib/format/dates";
import { getMyAccess } from "./access-actions";
import { EventsWorkspace } from "./workspace";
import { MembersWorkspace } from "./members-workspace";
import { StaffAccessWorkspace } from "./staff-access-workspace";
import { ActivityWorkspace } from "./activity-workspace";
import { RegistrationsWorkspace } from "./registrations-workspace";

type Access = Extract<Awaited<ReturnType<typeof getMyAccess>>, { ok: true }>["value"];

const workspaces = [
  { id: "events", label: "Events", permission: "events.draft" },
  { id: "registrations", label: "Registrations", permission: "registrations.read" },
  { id: "members", label: "Members", permission: "members.manage" },
  { id: "staff", label: "Staff access", permission: "staff.manage" },
  { id: "activity", label: "Activity", permission: "activity.read" },
] as const satisfies readonly { id: string; label: string; permission: Permission }[];

type WorkspaceId = (typeof workspaces)[number]["id"];

export function StaffAreas({ user }: { user: User }) {
  const [access, setAccess] = useState<Access>();
  const [active, setActive] = useState<WorkspaceId>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void user.getIdToken().then(getMyAccess).then(r => {
      if (!current) return;
      if (r.ok) { setAccess(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load your workspace permissions."); });
    return () => { current = false; };
  }, [user, attempt]);

  if (error) return <p role="alert">{error} <button onClick={() => setAttempt(a => a + 1)}>Retry</button></p>;
  if (!access) return <p role="status">Opening workspace…</p>;
  const available = workspaces.filter(w => access.permissions.includes(w.permission));
  if (!available.length) return <p role="alert">Your account has no access to a staff workspace.</p>;
  const current = available.find(w => w.id === active) ?? available[0];
  const temporary = access.roles.filter(r => r.expiresAt);

  return <>
    {temporary.length > 0 && <p className="notice mb-5">
      {temporary.map(r => `${staffRoles[r.role].label} access ends on ${formatKampalaDate(r.expiresAt!)}.`).join(" ")}
    </p>}
    {available.length > 1 && <nav aria-label="Staff workspaces" className="mb-6 flex flex-wrap gap-2">
      {available.map(w => <button key={w.id} aria-pressed={current.id === w.id} onClick={() => setActive(w.id)}>{w.label}</button>)}
    </nav>}
    {current.id === "events" && <EventsWorkspace user={user} />}
    {current.id === "registrations" && <RegistrationsWorkspace user={user} />}
    {current.id === "members" && <MembersWorkspace user={user} />}
    {current.id === "staff" && <StaffAccessWorkspace user={user} />}
    {current.id === "activity" && <ActivityWorkspace user={user} />}
  </>;
}
