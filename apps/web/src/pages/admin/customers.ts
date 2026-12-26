import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { fetchAdmin, postAdmin, useAdminToken } from "./api";

// Types of internal/admin/{customers,product_usage,today}.go.

export type CustomerPerson = {
  name: string;
  shop: string;
  phone: string;
  email: string;
  account_number: string;
  locale: string;
  created_at: string;
  last_seen: string;
  gold_until: string;
  gold_kind: "" | "paid" | "store" | "gift";
  messaged_at: string;
  follow_up_on: string;
  follow_up_reason: string;
  last_note: string;
};

export type Product = "inventory" | "roznamcha" | "hawala";
export const PRODUCTS: readonly Product[] = ["inventory", "roznamcha", "hawala"];
export const PRODUCT_NAMES: Record<Product, string> = {
  inventory: "Inventory",
  roznamcha: "Roznamcha",
  hawala: "Hawala",
};
export type UsageStage = "new" | "active" | "quiet" | "stopped" | "tried";
export type ProductUsageRow = {
  account_id: string;
  product: Product;
  stage: UsageStage;
  first_at: string;
  last_at: string;
  days: number;
  records: number;
  days_30: number;
  records_30: number;
  records_before: number;
  weeks: number[];
  parts: Record<string, number>;
  kaatas: string[];
};
export type ProductTotals = {
  product: Product;
  active_7: number;
  active_7_before: number;
  active_30: number;
  active_30_before: number;
  new_30: number;
  ever: number;
  stages: Partial<Record<UsageStage, number>>;
  daily: number[];
};
export type ProductUsage = {
  generated_at: string;
  today: string;
  products: ProductTotals[];
  rows: ProductUsageRow[];
  people: Record<string, CustomerPerson>;
};

export type TaskKind =
  | "follow_up"
  | "checkout"
  | "gold_ending"
  | "invoice"
  | "gold_ended"
  | "gift_ending"
  | "welcome"
  | "gold_quiet"
  | "quiet"
  | "lead"
  | "proposals"
  | "outreach";
export type TodayTask = {
  key: string;
  kind: TaskKind;
  account_id?: string;
  at?: string;
  reason?: string;
  products?: Product[];
  days?: number;
  plan?: string;
  amount_minor?: number;
  invoice?: string;
  count?: number;
  waiting?: number;
};
export type Today = {
  generated_at: string;
  today: string;
  tasks: TodayTask[];
  people: Record<string, CustomerPerson>;
  later: number;
  done_today: number;
};

export type CustomerNote = {
  id: number;
  kind: "note" | "whatsapp" | "done";
  body: string;
  created_at: string;
};
export type Customer = {
  account_id: string;
  person: CustomerPerson;
  notes: CustomerNote[];
  source: {
    key: string;
    title: string;
    channel: string;
    method: "play_referrer" | "browser" | "ip_match";
    at: string;
  } | null;
  usage: ProductUsageRow[];
  devices: {
    install_id: string;
    platform: string;
    app_version: string;
    name: string;
    locale: string;
    first_seen: string;
    last_seen: string;
    openings: number;
  }[];
  active_days: string[];
  outreach_status: string;
  outreach_at: string;
  today: string;
};

const customerPath = (id: string) => "/v1/admin/customers/" + encodeURIComponent(id);
export const customerKey = (token: string, id: string) => ["admin", "customer", token, id] as const;

// A server from before these pages answers 404. That is "not there yet", not a
// failure, so each hook gives null and the page says so.
export function todayQuery(token: string) {
  return {
    queryKey: ["admin", "today", token] as const,
    enabled: !!token,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      fetchAdmin<Today>("/v1/admin/today", token, { signal, unavailable: [404] }),
  };
}
export const useToday = () => useQuery(todayQuery(useAdminToken()));

export function productUsageQuery(token: string) {
  return {
    queryKey: ["admin", "product-usage", token] as const,
    enabled: !!token,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      fetchAdmin<ProductUsage>("/v1/admin/product-usage", token, { signal, unavailable: [404] }),
  };
}
export const useProductUsage = () => useQuery(productUsageQuery(useAdminToken()));

export function customerQuery(token: string, id: string) {
  return {
    queryKey: customerKey(token, id),
    enabled: !!token && !!id,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      fetchAdmin<Customer>(customerPath(id), token, { signal, unavailable: [404] }),
  };
}
export const useCustomer = (id: string) => useQuery(customerQuery(useAdminToken(), id));

export type CustomerMessages = { messages: Record<string, string>; lang: "" | "en" | "fa" | "ps" };
export const customerMessagesKey = (token: string) => ["admin", "customer-messages", token] as const;
export function useCustomerMessages() {
  const token = useAdminToken();
  return useQuery({
    queryKey: customerMessagesKey(token),
    enabled: !!token,
    staleTime: 10 * 60_000,
    refetchInterval: false,
    queryFn: ({ signal }) =>
      fetchAdmin<CustomerMessages>("/v1/admin/customers/messages", token, {
        signal,
        unavailable: [404],
      }),
  });
}

// Everything that shows a note, a follow-up or a message.
export function refreshCustomers(client: QueryClient) {
  return Promise.all(
    ["customer", "today", "product-usage", "outreach"].map((kind) =>
      client.invalidateQueries({ queryKey: ["admin", kind] }),
    ),
  );
}

type CustomerChange =
  | { do: "note"; id: string; kind: "note" | "whatsapp"; body: string }
  | { do: "forget-note"; id: string; note: number }
  | { do: "follow-up"; id: string; due_on: string; reason: string }
  | { do: "task"; key: string; id?: string; action: "done" | "later" | "back"; days?: number };
export function useCustomerChange() {
  const token = useAdminToken();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: CustomerChange) => {
      switch (change.do) {
        case "note":
          return postAdmin(customerPath(change.id) + "/notes", token, {
            kind: change.kind,
            body: change.body,
          });
        case "forget-note":
          return postAdmin(
            `${customerPath(change.id)}/notes/${change.note}`,
            token,
            undefined,
            "DELETE",
          );
        case "follow-up":
          return postAdmin(
            customerPath(change.id) + "/follow-up",
            token,
            { due_on: change.due_on, reason: change.reason },
            "PUT",
          );
        case "task":
          return postAdmin("/v1/admin/customers/task", token, {
            key: change.key,
            account_id: change.id ?? "",
            action: change.action,
            days: change.days ?? 0,
          });
      }
    },
    onSettled: () => refreshCustomers(client),
  });
}

export const customerURL = (id: string) => "#users?account=" + encodeURIComponent(id);
