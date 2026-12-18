// Exercise the same source that drives the notification tab and its full page.
// The tab-bar suite owns badge rendering, spoken counts and tap target geometry.
import assert from "node:assert/strict";
import { compileUI } from "./ui-fixture";

const page = {
  unread: 0,
  request_unread: undefined as number | undefined,
  items: [] as { kind: string; source_id: string; read: boolean }[],
};
const requests = { rows: [] as { id: string }[] };
const memberRequests = { rows: [] as { id: string }[] };
const friendRequests = { rows: [] as { id: string }[] };
const reminders = { rows: [{ id: "future" }], due: [] as { id: string }[] };
const { useNotificationInbox } = compileUI("../../components/NotificationInbox", {
  "react/jsx-runtime": {},
  react: {},
  "react-native": { StyleSheet: { create: (styles: unknown) => styles } },
  "expo-router": {},
  "@expo/vector-icons": {},
  "./Toast": {},
  "./Button": {},
  "./PublicPersonAvatar": {},
  "../lib/colors": { colors: {} },
  "../lib/direction": {},
  "../lib/format": {},
  "../lib/i18n": {},
  "../lib/tokens": { typography: {} },
  "../lib/tabs/use-inbox": { useInbox: () => ({ page }) },
  "../lib/tabs/open-notification": {},
  "../lib/notification-events": require("../notification-events"),
  "../lib/open-connection-notification": {},
  "../lib/db-tx": {},
  "../lib/use-customer-reminders": { useCustomerReminders: () => reminders },
  "../lib/use-people-requests": { usePeopleRequests: () => requests },
  "../lib/use-friend-requests": { useFriendRequests: () => friendRequests },
  "../lib/use-vault-member-requests": { useVaultMemberRequests: () => memberRequests },
  "../lib/vault-member-invite-intent": {},
});
const count = () => useNotificationInbox().count;
assert.equal(count(), 0, "Future reminders do not count as due");
page.unread = 150;
assert.equal(count(), 150, "The tab controls how large counts are displayed");
page.unread = 2;
reminders.due = [{ id: "today" }, { id: "yesterday" }];
assert.equal(count(), 4);
friendRequests.rows = [{ id: "friend" }];
memberRequests.rows = [{ id: "member" }];
requests.rows = [{ id: "ledger" }];
assert.equal(count(), 7);
page.items = [
  { kind: "friend_requested", source_id: "friend", read: false },
  { kind: "vault_invite_requested", source_id: "member", read: false },
  { kind: "shared_invite_requested", source_id: "ledger", read: false },
];
page.unread = 5;
assert.equal(count(), 7, "Unread notices with actionable cards count only once");
page.items = [];
page.request_unread = 3;
assert.equal(count(), 7, "Request totals work across paginated history");
page.request_unread = 4;
assert.equal(count(), 7, "Pending request notices remain counted before their card arrives");
page.unread = 0;
page.request_unread = 0;
assert.equal(count(), 5, "Reading notices does not clear outstanding actions");
requests.rows = [];
memberRequests.rows = [];
friendRequests.rows = [];
reminders.due = [];
assert.equal(count(), 0);
console.log(
  "PASS notification badge source: pending requests, unread history, deduplication, due and future reminders",
);
