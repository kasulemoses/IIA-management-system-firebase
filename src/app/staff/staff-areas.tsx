"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { staffRoles, type Permission } from "@/features/access/model";
import { dashboardSections } from "@/features/dashboard/model";
import { staffReports } from "@/features/staff-reports/model";
import { formatKampalaDate } from "@/lib/format/dates";
import { getMyAccess } from "./access-actions";
import { EventsWorkspace } from "./workspace";
import { MembersWorkspace } from "./members-workspace";
import { ApplicationsWorkspace } from "./applications-workspace";
import { StaffAccessWorkspace } from "./staff-access-workspace";
import { ActivityWorkspace } from "./activity-workspace";
import { RegistrationsWorkspace } from "./registrations-workspace";
import { PaymentsWorkspace } from "./payments-workspace";
import { CheckInWorkspace } from "./check-in-workspace";
import { OverviewWorkspace } from "./overview-workspace";
import { ReportsWorkspace } from "./reports-workspace";

type Access = Extract<Awaited<ReturnType<typeof getMyAccess>>, { ok: true }>["value"];

/** Anyone who can see at least one overview section gets the Overview first. */
const overviewPermissions = [...new Set(Object.values(dashboardSections).flat())] as Permission[];

const reportPermissions = [...new Set(Object.values(staffReports).flatMap(r => r.anyOf))] as Permission[];

/** Each workspace appears when the person holds any one of its permissions. */
const workspaces = [
  { id: "overview", label: "Overview", anyOf: overviewPermissions },
  { id: "events", label: "Events", anyOf: ["events.draft"] },
  { id: "registrations", label: "Registrations", anyOf: ["registrations.read"] },
  { id: "payments", label: "Payments", anyOf: ["payments.record", "payments.approve"] },
  { id: "checkIn", label: "Check-in", anyOf: ["checkin.scan"] },
  { id: "applications", label: "Applications", anyOf: ["members.manage", "members.approve"] },
  { id: "members", label: "Members", anyOf: ["members.manage", "members.approve"] },
  { id: "reports", label: "Reports", anyOf: reportPermissions },
  { id: "staff", label: "Staff access", anyOf: ["staff.manage"] },
  { id: "activity", label: "Activity", anyOf: ["activity.read"] },
] as const satisfies readonly { id: string; label: string; anyOf: readonly Permission[] }[];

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
  const available = workspaces.filter(w => w.anyOf.some(p => access.permissions.includes(p)));
  if (!available.length) return <p role="alert">Your account has no access to a staff workspace.</p>;
  const current = available.find(w => w.id === active) ?? available[0];
  const temporary = access.roles.filter(r => r.expiresAt);

  return <>
    {temporary.length > 0 && <p className="notice mb-5 print:hidden">
      {temporary.map(r => `${staffRoles[r.role].label} access ends on ${formatKampalaDate(r.expiresAt!)}.`).join(" ")}
    </p>}
    {available.length > 1 && <nav aria-label="Staff workspaces" className="workspace-tabs mb-8 print:hidden">
      {available.map(w => <button key={w.id} aria-pressed={current.id === w.id} onClick={() => setActive(w.id)}>{w.label}</button>)}
    </nav>}
    {current.id === "overview" && <OverviewWorkspace user={user}
      open={to => available.some(w => w.id === to) ? () => { setActive(to); window.scrollTo({ top: 0 }); } : null} />}
    {current.id === "events" && <EventsWorkspace user={user} />}
    {current.id === "registrations" && <RegistrationsWorkspace user={user} />}
    {current.id === "payments" && <PaymentsWorkspace user={user} />}
    {current.id === "checkIn" && <CheckInWorkspace user={user} />}
    {current.id === "applications" && <ApplicationsWorkspace user={user} />}
    {current.id === "members" && <MembersWorkspace user={user} />}
    {current.id === "reports" && <ReportsWorkspace user={user} />}
    {current.id === "staff" && <StaffAccessWorkspace user={user} />}
    {current.id === "activity" && <ActivityWorkspace user={user} />}
  </>;
}
