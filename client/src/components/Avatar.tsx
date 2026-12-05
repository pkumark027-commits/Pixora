import type { User } from "../types";

export function Avatar({ user, size = "md", ring = false }: { user: Pick<User, "name" | "username" | "avatar">; size?: "sm" | "md" | "lg"; ring?: boolean }) {
  const initials = (user.name || user.username).slice(0, 1).toUpperCase();
  return (
    <span className={`avatar avatar-${size}${ring ? " avatar-ring" : ""}`}>
      {user.avatar ? <img src={user.avatar} alt={`${user.name}'s profile`} /> : <span>{initials}</span>}
    </span>
  );
}
