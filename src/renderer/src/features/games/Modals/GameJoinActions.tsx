import { readConfig } from "@renderer/api/data";
import { useFriends } from "@renderer/features/friends/api/useFriends";
import { normalizeServerHistory } from "@renderer/features/watcher/nativePanelData";
import {
  AccountStatus,
  JoinMethod,
  type Account,
  type JoinConfig,
} from "@renderer/types";
import { useQuery } from "@tanstack/react-query";
import { Clock, Link2, Users } from "lucide-react";
import { useState } from "react";

const actionClass =
  "flex min-w-0 items-center justify-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5 text-sm font-medium text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:cursor-not-allowed disabled:text-[var(--color-text-muted)]";

export default function GameJoinActions({
  account,
  placeId,
  active,
  privacyMode,
  onLaunch,
  onCopyLink,
}: {
  account?: Account | null;
  placeId: string;
  active: boolean;
  privacyMode?: boolean;
  onLaunch: (config: JoinConfig) => void;
  onCopyLink: () => void;
}) {
  const [showFriends, setShowFriends] = useState(false);
  const numericPlaceId = /^\d+$/.test(placeId) ? Number(placeId) : 0;
  const canJoin = Boolean(
    active &&
    account?.cookie &&
    !account.cookieInvalid &&
    Number.isSafeInteger(numericPlaceId) &&
    numericPlaceId > 0,
  );
  const friends = useFriends(
    canJoin && showFriends && !privacyMode ? (account ?? null) : null,
  );
  const history = useQuery({
    queryKey: ["native", "serverHistory"],
    queryFn: () => readConfig<unknown>("serverHistory"),
    select: normalizeServerHistory,
    enabled: canJoin,
  });
  const lastVisit =
    canJoin && !history.isError
      ? history.data?.visits.find(
          (visit) =>
            visit.accountId === account?.id && visit.placeId === numericPlaceId,
        )
      : undefined;
  const here = (friends.data ?? []).filter(
    (friend) =>
      friend.accountId === account?.id &&
      friend.status === AccountStatus.InGame &&
      friend.gameActivity?.placeId === String(numericPlaceId) &&
      /^\d+$/.test(friend.userId) &&
      Number.isSafeInteger(Number(friend.userId)) &&
      Number(friend.userId) > 0,
  );
  const rejoinLabel = !canJoin
    ? "Rejoin last server"
    : history.isError
      ? "History unavailable"
      : lastVisit
        ? "Rejoin last server"
        : history.isPending
          ? "Loading history…"
          : "No recent server";
  return (
    <div className="grid grid-cols-3 gap-3">
      <button
        type="button"
        className={actionClass}
        disabled={!canJoin || privacyMode}
        aria-expanded={showFriends && !privacyMode}
        aria-label="Join friends"
        title={
          privacyMode
            ? "Friends are hidden in privacy mode"
            : !canJoin
              ? "Select one signed-in account to join friends"
              : undefined
        }
        onClick={() => setShowFriends((visible) => !visible)}
      >
        <Users size={16} className="shrink-0" />
        <span className="hidden sm:inline">Join friends</span>
        <span className="sm:hidden">Friends</span>
      </button>
      <button
        type="button"
        className={actionClass}
        disabled={!lastVisit}
        aria-label={rejoinLabel}
        title={
          !canJoin
            ? "Select one signed-in account to rejoin its recent server"
            : undefined
        }
        onClick={() => {
          if (lastVisit)
            onLaunch({
              method: JoinMethod.JobId,
              target: `${lastVisit.placeId}:${lastVisit.jobId}`,
              accountId: lastVisit.accountId,
            });
        }}
      >
        <Clock size={16} className="shrink-0" />
        <span className="hidden sm:inline">{rejoinLabel}</span>
        <span className="sm:hidden">Rejoin</span>
      </button>
      <button
        type="button"
        onClick={onCopyLink}
        className={actionClass}
        disabled={!active}
        aria-label="Copy link"
      >
        <Link2 size={16} className="shrink-0" />
        <span className="hidden sm:inline">Copy link</span>
        <span className="sm:hidden">Share</span>
      </button>
      {showFriends && canJoin && !privacyMode && (
        <section
          aria-label="Friends in this place"
          className="col-span-full space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
        >
          {friends.isPending ? (
            <p role="status" className="text-xs text-[var(--color-text-muted)]">
              Checking friend activity…
            </p>
          ) : friends.isError ? (
            <p
              role="alert"
              className="text-xs text-[var(--color-text-secondary)]"
            >
              Could not load friend activity.{" "}
              <button
                type="button"
                className="underline"
                onClick={() => void friends.refetch()}
              >
                Retry
              </button>
            </p>
          ) : here.length ? (
            <ul className="max-h-44 space-y-1 overflow-y-auto">
              {here.map((friend) => (
                <li key={friend.userId}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-[var(--color-surface-hover)]"
                    onClick={() => {
                      if (account)
                        onLaunch({
                          method: JoinMethod.Friend,
                          target: `${friend.userId}:${numericPlaceId}`,
                          accountId: account.id,
                        });
                    }}
                  >
                    <span className="min-w-0 truncate">
                      {friend.displayName || friend.username}
                    </span>
                    <span className="shrink-0 text-xs text-[var(--accent-color-text)]">
                      Join
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--color-text-muted)]">
              No friends have visible activity in this place.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
