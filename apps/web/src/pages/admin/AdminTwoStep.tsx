import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "../../components/Toast";
import { turnOffTwoStep, useAdminToken } from "./api";

const BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-brand-border bg-white px-3 py-2 text-sm font-medium text-brand-ink transition hover:bg-brand-ivory focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

/** The way back in for someone who lost their phone and their recovery codes. */
export function AdminTwoStep({
  accountID,
  accountName,
}: {
  accountID: string;
  accountName: string;
}) {
  const token = useAdminToken();
  const client = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const off = useMutation({
    mutationFn: () => turnOffTwoStep(token, accountID),
    onSuccess: () => toast.push(`Two-step verification is off for ${accountName}`, "success"),
    onError: (error) => toast.push(error.message || "It couldn’t be turned off.", "error"),
    onSettled: () => client.invalidateQueries({ queryKey: ["admin", "users"] }),
  });
  return (
    <section className="mt-5 min-w-0" aria-label="Two-step verification">
      <h4 className="text-xs font-semibold text-brand-sub">Two-step verification is on</h4>
      <p className="mt-1 text-xs leading-5 text-brand-sub">
        {asking ? (
          <>
            Are you sure this is <bdi>{accountName}</bdi>? Whoever knows the password can then sign
            in without a code. They get an email about it.
          </>
        ) : (
          "Turn it off only for someone who lost their phone and their recovery codes, and only after making sure it’s really them."
        )}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={BUTTON}
          disabled={off.isPending}
          onClick={(event) => {
            // The second half of a double click must not answer the question.
            if (event.detail > 1) return;
            if (asking) off.mutate();
            else setAsking(true);
          }}
        >
          {asking ? "Yes, turn it off" : "Turn off…"}
        </button>
        {asking && (
          <button
            type="button"
            className={BUTTON}
            disabled={off.isPending}
            onClick={() => setAsking(false)}
          >
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}
