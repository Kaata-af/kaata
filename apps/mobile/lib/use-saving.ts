// One line of truth per control on a person's page: it moves with the finger,
// says "Saving…", and goes back when the server said no.
import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { AccessibilityInfo, Platform } from "react-native";
import { useToast } from "../components/Toast";
import type { ActionFailure, ActionResult } from "./member-actions";
import { membersText } from "./members-copy";

type Row = { status: "saving" | "saved" | ActionFailure; value?: unknown };
const SAVED_MS = 2_000;

/** The line for a change that didn't go through. */
export function failureLine(reason: ActionFailure, name: string): string {
  if (reason === "needs_sign_in") return membersText("needsSignIn", { name });
  if (reason === "owner_only") return membersText("ownerOnlyPerson");
  if (reason === "signed_out") return membersText("signInToChange");
  return membersText("notSaved");
}

export function useSaving(name: string, sameKaata: () => boolean) {
  const toast = useToast();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const writing = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const mounted = useRef(true);
  const focused = useRef(true);
  const latest = useRef(sameKaata);
  latest.current = sameKaata;

  const put = (key: string, row: Row | null) => {
    if (!mounted.current) return;
    setRows((now) => {
      const next = { ...now };
      if (row) next[key] = row;
      else delete next[key];
      return next;
    });
  };

  useEffect(() => {
    mounted.current = true;
    const waiting = timers.current;
    return () => {
      mounted.current = false;
      waiting.forEach((timer) => clearTimeout(timer));
      waiting.clear();
    };
  }, []);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        // Nothing old is waiting on return; a write still under way stays.
        if (mounted.current)
          setRows((now) =>
            Object.fromEntries(Object.entries(now).filter(([key]) => writing.current.has(key))),
          );
      };
    }, []),
  );

  /** A second tap on the same control while it saves does nothing. */
  async function save(
    key: string,
    what: string,
    value: unknown,
    work: () => Promise<ActionResult>,
  ): Promise<boolean> {
    if (writing.current.has(key)) return false;
    writing.current.add(key);
    clearTimeout(timers.current.get(key));
    put(key, { status: "saving", value });
    const result = await work();
    writing.current.delete(key);
    const here = mounted.current && focused.current;
    if (result.ok) {
      put(key, here ? { status: "saved" } : null);
      if (here)
        timers.current.set(
          key,
          setTimeout(() => put(key, null), SAVED_MS),
        );
      if (here) announce(membersText("saved"));
      return true;
    }
    // Another account or kaata: nothing is said about the one before.
    if (result.reason === "changed" || !latest.current()) put(key, null);
    else if (here) {
      put(key, { status: result.reason });
      announce(failureLine(result.reason, name));
    } else {
      // The owner must not believe something was closed when it was not.
      put(key, null);
      toast.push(membersText("notSavedFor", { name, what }), "error");
    }
    return false;
  }

  return {
    save,
    /** What the control shows meanwhile, else what is known to be saved. */
    value<T>(key: string, saved: T): T {
      const row = rows[key];
      return row?.status === "saving" ? (row.value as T) : saved;
    },
    line(key: string): string | null {
      const status = rows[key]?.status;
      if (!status) return null;
      return status === "saving" || status === "saved"
        ? membersText(status)
        : failureLine(status, name);
    },
    busy: (key: string) => rows[key]?.status === "saving",
  };
}

// Android reads the line's live region by itself.
function announce(text: string) {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}
