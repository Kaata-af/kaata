import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { adminProKey, AdminProPaymentError, type AdminProStatus } from "./admin-pro";
import { AdminProGrantError } from "./admin-pro-grants";
import { useAdminToken } from "./api";

export type GoldEditorProps = {
  accountID: string;
  accountName: string;
  accountContact?: string;
  status: AdminProStatus;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  openEditor?: boolean;
};

export function useGoldEditor<Request, Result>(
  { accountID, onBusyChange, disabled, status }: GoldEditorProps,
  operation: "record-payment" | "change-grant",
  write: (token: string, id: string, request: Request) => Promise<Result>,
  editing: boolean,
  review: Request | null,
  onSuccess: () => void,
) {
  const client = useQueryClient();
  const token = useAdminToken();
  const key = adminProKey(token, accountID);
  const lock = { mutationKey: [...key, operation], exact: true };
  const busy = useIsMutating(lock) > 0;
  const [uncertain, setUncertain] = useState(false);
  const save = useMutation({
    mutationKey: lock.mutationKey,
    mutationFn: (request: Request) => write(token, accountID, request),
    retry: false,
    onSuccess: () => {
      setUncertain(false);
      onSuccess();
    },
    onError: (error) => {
      // A failed retry (e.g. rate limiting) cannot rule out an earlier write.
      if (error instanceof AdminProPaymentError || error instanceof AdminProGrantError) {
        if (error.kind === "unconfirmed") setUncertain(true);
        if (error.kind === "conflict") setUncertain(false);
      }
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({ queryKey: ["admin", "billing-index"] }),
        operation === "record-payment" &&
          client.invalidateQueries({ queryKey: ["admin", "revenue", token] }),
      ]);
    },
  });
  const conflict =
    (save.error instanceof AdminProPaymentError || save.error instanceof AdminProGrantError) &&
    save.error.kind === "conflict";

  const locked = editing || busy;
  useEffect(() => {
    onBusyChange?.(locked);
  }, [onBusyChange, locked]);

  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (editing || opened.current) heading.current?.focus();
    opened.current = editing;
  }, [editing, review]);

  const blocked =
    busy ||
    conflict ||
    status.account_id.toLowerCase() !== accountID.toLowerCase() ||
    (!!disabled && !uncertain);
  function confirm() {
    // Guard a second click before React has rendered the pending state.
    if (review && !blocked && !client.isMutating(lock)) save.mutate(review);
  }

  return { save, busy, blocked, uncertain, conflict, confirm, heading };
}

export function ReviewAccount({ accountID, accountName, accountContact }: GoldEditorProps) {
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <dt className="text-brand-sub">Account</dt>
      <dd className="mt-1 font-medium">
        <bdi>{accountName}</bdi>
      </dd>
      {accountContact && accountContact !== accountName && (
        <dd>
          <bdi>{accountContact}</bdi>
        </dd>
      )}
      <dd className="mt-1 text-xs text-brand-sub">
        <bdi>{accountID}</bdi>
      </dd>
    </div>
  );
}
