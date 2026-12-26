import { useQuery } from "@tanstack/react-query";
import { fetchAdmin, useAdminToken, type UserRow } from "./api";

export type DirectoryAccount = Pick<
  UserRow,
  | "account_id"
  | "account_number"
  | "billing_unavailable"
  | "name"
  | "email"
  | "ledger_name"
  | "ledger_phone"
  | "shop_name"
  | "created_at"
  | "excluded"
> & { first_active_on?: string };

export type DirectoryInstall = {
  install_id: string;
  self_name: string;
  self_phone: string;
  shop_name: string;
};

export type AdminDirectory = { accounts: DirectoryAccount[]; anonymous: DirectoryInstall[] };

export function useAdminDirectory(enabled = true) {
  const token = useAdminToken();
  return useQuery({
    queryKey: ["admin", "directory", token],
    queryFn: ({ signal }) =>
      fetchAdmin<AdminDirectory>("/v1/admin/directory", token, { signal, unavailable: [404] }),
    enabled: enabled && !!token,
  });
}
