"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { staffAreas } from "./member-actions";
import { EventsWorkspace } from "./workspace";
import { MembersWorkspace } from "./members-workspace";

export function StaffAreas({ user }: { user: User }) {
  const [areas, setAreas] = useState<{ members: boolean; events: boolean }>();
  const [active, setActive] = useState<"events" | "members">("events");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void user.getIdToken().then(staffAreas).then(r => {
      if (!current) return;
      if (r.ok) { setAreas(r.value); setError(""); } else setError(r.message);
    }).catch(() => { if (current) setError("Could not load your workspace permissions."); });
    return () => { current = false; };
  }, [user, attempt]);
  if (error) return <p role="alert">{error} <button onClick={() => setAttempt(a => a + 1)}>Retry</button></p>;
  if (!areas) return <p role="status">Opening workspace…</p>;
  if (!areas.events && !areas.members) return <p role="alert">Your account has no access to a staff workspace.</p>;
  const showMembers = areas.members && (!areas.events || active === "members");
  return <>
    {areas.members && areas.events && <nav aria-label="Staff workspaces" className="mb-5 flex gap-3">
      <button aria-pressed={!showMembers} onClick={() => setActive("events")}>Events</button>
      <button aria-pressed={showMembers} onClick={() => setActive("members")}>Members</button>
    </nav>}
    {showMembers ? <MembersWorkspace user={user} /> : <EventsWorkspace user={user} />}
  </>;
}
