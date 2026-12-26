import { Check, Clock } from "lucide-react";
import { useState } from "react";
import { WhatsAppGlyph } from "../../components/WhatsApp";
import { CustomerContact, type Contact } from "./CustomerContact";
import {
  customerURL,
  PRODUCT_NAMES,
  useCustomerChange,
  useToday,
  type TaskKind,
  type TodayTask,
} from "./customers";
import { afghani, ago, dayWords, plural } from "./format";
import { Head, Loading } from "./kit/parts";
import { leadMessage, personName, quietMessage, type MessageKind } from "./messages";
import { ErrorCard } from "./ui";

const GROUPS: { kind: TaskKind; title: string; message: MessageKind }[] = [
  { kind: "follow_up", title: "Follow up", message: "follow_up" },
  { kind: "checkout", title: "Started to pay, didn’t finish", message: "checkout" },
  { kind: "gold_ending", title: "Gold ends soon", message: "gold_ending" },
  { kind: "invoice", title: "Unpaid invoices", message: "invoice" },
  { kind: "gold_ended", title: "Gold has ended", message: "gold_ended" },
  { kind: "gift_ending", title: "Free Gold ends soon", message: "gift_ending" },
  { kind: "welcome", title: "New Gold customers", message: "welcome" },
  { kind: "gold_quiet", title: "Pay for Gold, but stopped using Kaata", message: "gold_quiet" },
  { kind: "quiet", title: "Stopped using a product", message: "gold_quiet" },
  { kind: "lead", title: "Use Kaata a lot, no Gold yet", message: "hello" },
];
const PAGE = 5;

function reason(task: TodayTask) {
  const products = task.products?.map((product) => PRODUCT_NAMES[product]).join(", ");
  switch (task.kind) {
    case "follow_up":
      return [task.reason, task.at && dayWords(task.at)].filter(Boolean).join(" · ");
    case "checkout":
    case "invoice":
      return [
        task.invoice,
        task.amount_minor && afghani(task.amount_minor),
        task.at && ago(task.at),
      ]
        .filter(Boolean)
        .join(" · ");
    case "gold_ending":
    case "gift_ending":
      return task.at ? `Ends ${dayWords(task.at)}` : "";
    case "gold_ended":
      return task.at ? `Ended ${dayWords(task.at)}` : "";
    case "welcome":
      return task.at ? `Paid ${ago(task.at)}` : "";
    case "quiet":
    case "gold_quiet":
      return [products, task.at && `last used ${ago(task.at)}`].filter(Boolean).join(" · ");
    default:
      return [products, task.days && `${plural(task.days, "day")} this month`]
        .filter(Boolean)
        .join(" · ");
  }
}

/** Everything that waits for Matee, the most urgent first. */
export function Today() {
  const today = useToday();
  const change = useCustomerChange();
  const [open, setOpen] = useState<ReadonlySet<TaskKind>>(new Set());
  const [contact, setContact] = useState<Contact | null>(null);
  const [undo, setUndo] = useState<TodayTask | null>(null);
  const data = today.data;
  if (today.isPending) return <Loading />;
  if (!data)
    return (
      <ErrorCard
        message={
          today.isError
            ? "Today’s list couldn’t be loaded."
            : "The server doesn’t have this list yet. Try again in a few minutes."
        }
        onRetry={() => void today.refetch()}
      />
    );
  const act = (task: TodayTask, action: "done" | "later" | "back") => {
    change.mutate({ do: "task", key: task.key, id: task.account_id, action, days: 3 });
    setUndo(action === "back" ? null : task);
  };
  const links = [
    {
      task: data.tasks.find((task) => task.kind === "proposals"),
      href: "#sponsor-proposals",
      label: "promotion proposals waiting",
    },
    {
      task: data.tasks.find((task) => task.kind === "outreach"),
      href: "#outreach",
      label: "people to write to in Outreach",
    },
  ].filter(({ task }) => task?.count);
  const groups = GROUPS.map((group) => ({
    ...group,
    tasks: data.tasks.filter((task) => task.kind === group.kind && data.people[task.account_id!]),
  })).filter((group) => group.tasks.length);
  return (
    <div className="ka-stack">
      <Head title="Today">
        <span className="ka-muted">
          {plural(
            groups.reduce((sum, group) => sum + group.tasks.length, 0),
            "person",
            "people",
          )}{" "}
          to write to
          {data.done_today > 0 && ` · ${data.done_today} done today`}
          {data.later > 0 && ` · ${data.later} for later`}
        </span>
      </Head>
      {(undo || change.error) && (
        <div className="ka-notice" data-tone={change.error ? "problem" : "plain"} role="status">
          {change.error ? `This was not saved. ${change.error.message}` : "Taken off the list."}
          {undo && !change.error && (
            <button type="button" className="ka-link" onClick={() => act(undo, "back")}>
              Undo
            </button>
          )}
        </div>
      )}
      {links.length > 0 && (
        <p className="ka-notice" data-tone="plain">
          <span className="flex flex-wrap gap-x-5 gap-y-1">
            {links.map(({ task, href, label }) => (
              <a key={href} href={href} className="ka-link">
                {task!.count!.toLocaleString("en-US")} {label}
              </a>
            ))}
          </span>
        </p>
      )}
      {!groups.length && <p className="ka-empty">Nobody is waiting. Well done.</p>}
      {groups.map(({ kind, title, message, tasks }) => (
        <section key={kind} className="ka-list" aria-label={title}>
          <header className="ka-list-head">
            <h2>{title}</h2>
            <span className="ka-muted">{tasks.length}</span>
          </header>
          <ul className="ka-rows">
            {tasks.slice(0, open.has(kind) ? undefined : PAGE).map((task) => {
              const person = data.people[task.account_id!];
              const product = task.products?.[0];
              return (
                <li key={task.key} className="ka-row">
                  <div className="ka-row-main">
                    <a className="ka-person-name" href={customerURL(task.account_id!)}>
                      <bdi>{personName(person) || person.email || "No name"}</bdi>
                    </a>
                    <span className="ka-person-sub" dir="auto">
                      {reason(task)}
                    </span>
                  </div>
                  <div className="ka-row-tools">
                    <button
                      type="button"
                      className="ka-btn"
                      data-small
                      onClick={() =>
                        setContact({
                          id: task.account_id!,
                          person,
                          task: task.key,
                          kind:
                            kind === "quiet"
                              ? quietMessage(product)
                              : kind === "lead"
                                ? leadMessage(product)
                                : message,
                          facts: {
                            day: task.at,
                            amount_minor: task.amount_minor,
                            invoice: task.invoice,
                            plan: task.plan,
                          },
                        })
                      }
                    >
                      <WhatsAppGlyph /> Write
                    </button>
                    <button
                      type="button"
                      className="ka-btn"
                      data-small
                      data-icon
                      data-look="ghost"
                      aria-label="Later, in 3 days"
                      title="Later, in 3 days"
                      disabled={change.isPending}
                      onClick={() => act(task, "later")}
                    >
                      <Clock />
                    </button>
                    <button
                      type="button"
                      className="ka-btn"
                      data-small
                      data-icon
                      data-look="ghost"
                      aria-label="Done"
                      title="Done"
                      disabled={change.isPending}
                      onClick={() => act(task, "done")}
                    >
                      <Check />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {tasks.length > PAGE && !open.has(kind) && (
            <button
              type="button"
              className="ka-more"
              onClick={() => setOpen(new Set([...open, kind]))}
            >
              Show all {tasks.length}
            </button>
          )}
        </section>
      ))}
      {contact && (
        <CustomerContact key={contact.id} contact={contact} onClose={() => setContact(null)} />
      )}
    </div>
  );
}
