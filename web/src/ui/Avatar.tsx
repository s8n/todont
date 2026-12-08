import { useState } from 'react';
import { useData } from '../session';

/** An account's picture, or its initial when it has none (or the picture cannot be fetched). */
export function Avatar({ userId, className = 'avatar', title }: { userId: string | null | undefined; className?: string; title?: string }) {
  const d = useData();
  const user = d.user(userId);
  const [failed, setFailed] = useState<number | null>(null);
  const at = user?.avatarAt ?? null;
  if (user && at && failed !== at) {
    return (
      <img
        className={`${className} avatar-img`}
        src={`/api/users/${user.id}/avatar?v=${at}`}
        alt={title ?? user.name}
        title={title ?? user.name}
        onError={() => setFailed(at)}
      />
    );
  }
  return <span className={className} title={title}>{(user?.name ?? '?').slice(0, 1).toUpperCase()}</span>;
}
