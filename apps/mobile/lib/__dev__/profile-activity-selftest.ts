import assert from "node:assert/strict";
import type { SessionSnapshot } from "../auth";
import * as activity from "../profile-activity";
import { compileUI, deferred, jsx, settleUI, uiHooks } from "./ui-fixture";

const end_date = "2024-03-02";
const days = [
  { date: "2023-03-04", level: 4 },
  { date: "2024-02-29", level: 1 },
];
const calendar = activity.readActivityCalendar({ end_date, days })!;
assert.deepEqual(calendar, { end_date, days });
assert.equal(activity.readActivityCalendar({ end_date: "2023-02-29", days: [] }), undefined);
for (const invalid of [
  [{ date: "2023-03-03", level: 1 }],
  [{ date: "2024-03-03", level: 1 }],
  [{ date: "2024-03-02", level: 0 }],
  [{ date: "2024-03-02", level: 5 }],
  [days[0], days[0]],
  [...days].reverse(),
])
  assert.equal(activity.readActivityCalendar({ end_date, days: invalid }), undefined);

const grid = activity.activityGrid(calendar);
assert.equal(grid.cells.length, 365);
assert.equal(grid.columns, 53);
assert.equal(grid.cells[0].date, "2023-03-04");
assert.equal(grid.cells[0].row, 6);
assert.equal(grid.cells[1].row, 0, "Sunday starts a new column");
assert.equal(grid.cells.find((day) => day.date === "2024-02-29")?.level, 1);
assert.equal(grid.cells.at(-1)?.date, end_date);
assert.equal(grid.cells.at(-1)?.level, 0);

class SessionChangedError extends Error {}
class SignInFailedError extends Error {}

function fixture() {
  let account = "owner";
  let bindingVersion = 0;
  let enabledOnServer = false;
  const ui = uiHooks();
  const reply = deferred<{ enabled: boolean; activity_calendar: activity.ActivityCalendar }>();
  const dispatched: unknown[][] = [];
  const useOwnProfileActivity = compileUI("../use-own-profile-activity", {
    react: ui.react,
    "react-native": { AppState: { addEventListener: () => ({ remove() {} }) } },
    "./auth": {
      SessionChangedError,
      SignInFailedError,
      captureCurrentSession: async () => ({
        accountId: account,
        jwt: "owner-token",
        bindingVersion,
      }),
      applyForCurrentSession: async (session: SessionSnapshot, work: () => Promise<unknown>) => {
        if (session.accountId !== account || session.bindingVersion !== bindingVersion)
          throw new SessionChangedError();
        return work();
      },
      accountRequest: async (method: string, path: string, payload: unknown, token: string) => {
        dispatched.push([method, path, payload, token]);
        return method === "PUT"
          ? reply.promise
          : { enabled: enabledOnServer, activity_calendar: calendar };
      },
    },
    "./db-tx": { getSessionAccountIdSync: () => account },
    "./profile-activity": activity,
  })
    .useOwnProfileActivity as (typeof import("../use-own-profile-activity"))["useOwnProfileActivity"];
  return {
    dispatched,
    reply,
    saveOnServer() {
      enabledOnServer = true;
    },
    changeSession() {
      bindingVersion++;
      account = "another";
    },
    render: (active = true) =>
      ui.render(() => jsx("Activity", { state: useOwnProfileActivity("owner", active) })).props
        .state as ReturnType<typeof useOwnProfileActivity>,
  };
}

async function main() {
  const path = "/v1/account/activity-calendar";
  const normal = fixture();
  normal.render(false);
  await settleUI();
  assert.deepEqual(normal.dispatched, [], "hidden profile does not load activity");
  normal.render();
  await settleUI();
  const loaded = normal.render();
  assert.deepEqual(loaded.value, { enabled: false, calendar });
  const change = loaded.change(true);
  const duplicate = loaded.change(true);
  await settleUI();
  assert.deepEqual(normal.dispatched, [
    ["GET", path, undefined, "owner-token"],
    ["PUT", path, { enabled: true }, "owner-token"],
  ]);
  assert.equal(
    normal.render().value?.enabled,
    false,
    "sharing is not assumed before server confirmation",
  );
  normal.reply.resolve({ enabled: true, activity_calendar: calendar });
  await Promise.all([change, duplicate]);
  assert.equal(normal.render().value?.enabled, true);

  const stale = fixture();
  stale.render();
  await settleUI();
  const saving = stale.render().change(true);
  await settleUI();
  stale.changeSession();
  stale.reply.resolve({ enabled: true, activity_calendar: calendar });
  await saving;
  assert.equal(
    stale.render().value?.enabled,
    false,
    "late response cannot update a replaced session",
  );
  const lost = fixture();
  lost.render();
  await settleUI();
  const losingReply = lost.render().change(true);
  await settleUI();
  lost.saveOnServer();
  lost.reply.reject(new Error("response lost"));
  await losingReply;
  await settleUI();
  assert.equal(lost.render().value?.enabled, true, "a lost reply reloads the real setting");
  assert.equal(lost.render().issue, null);
  console.log(
    "Profile activity validated rolling dates, sparse levels, and account-scoped sharing.",
  );
}

void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
