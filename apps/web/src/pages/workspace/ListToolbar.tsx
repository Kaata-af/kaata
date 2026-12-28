import { EllipsisVertical, ListFilter, X } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n, type Lang } from "../../lib/i18n";
import { ActionMenu } from "./MenuSheet";
import { Icon } from "./WorkspaceUI";
import "./ListToolbar.css";

const en = {
  filter: "Filter",
  more: "More options",
  clear: "Clear filters",
  showing: "Showing {shown} of {total}",
  next: "Show more",
};
export const listCopy: Record<Lang, typeof en> = {
  en,
  fa: {
    filter: "فیلتر",
    more: "گزینه‌های بیشتر",
    clear: "پاک کردن فیلترها",
    showing: "نمایش {shown} از {total}",
    next: "نمایش بیشتر",
  },
  ps: {
    filter: "فلټر",
    more: "نور انتخابونه",
    clear: "فلټرونه پاک کړئ",
    showing: "له {total} څخه {shown} ښکاري",
    next: "نور ښکاره کړئ",
  },
};

// Every list in the workspace puts the same controls in the same order:
// heading, segments, search, one filter menu, then anything less common.
export function SearchField({
  id,
  latinDigits,
  label,
  value,
  disabled,
  onChange,
}: {
  id?: string;
  label: string;
  latinDigits?: boolean;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="workspace-search">
      <Icon name="search" />
      <span className="sr-only">{label}</span>
      <input
        id={id}
        type="search"
        data-latin-digits={latinDigits || undefined}
        placeholder={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        // Inside a form, Enter would save it instead of searching.
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
    </label>
  );
}

export function FilterMenu({
  count,
  children,
}: {
  count?: number;
  children: (close: () => void) => ReactNode;
}) {
  const label = listCopy[useI18n().lang].filter;
  return (
    <ActionMenu
      className="workspace-filter"
      label={label}
      text={label}
      count={count}
      icon={<ListFilter aria-hidden="true" />}
    >
      {children}
    </ActionMenu>
  );
}

export function MoreMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const label = listCopy[useI18n().lang].more;
  return (
    <ActionMenu
      className="workspace-more"
      label={label}
      icon={<EllipsisVertical aria-hidden="true" />}
    >
      {children}
    </ActionMenu>
  );
}

export function FilterChip({
  label,
  icon,
  onClear,
}: {
  label: string;
  icon?: ReactNode;
  onClear: () => void;
}) {
  const { clear } = listCopy[useI18n().lang];
  return (
    <button
      type="button"
      className="workspace-chip"
      aria-label={`${clear} · ${label}`}
      onClick={onClear}
    >
      {icon}
      <bdi>{label}</bdi>
      <X aria-hidden="true" />
    </button>
  );
}

// How much of a long list is on the page, and the button for the rest of it.
export function ListFooter({
  shown,
  total,
  onMore,
}: {
  shown: number;
  total: number;
  onMore: () => void;
}) {
  const { showing, next } = listCopy[useI18n().lang];
  return (
    <footer className="workspace-list-footer">
      <span>{showing.replace("{shown}", String(shown)).replace("{total}", String(total))}</span>
      {shown < total && (
        <button type="button" className="workspace-button small" onClick={onMore}>
          {next}
        </button>
      )}
    </footer>
  );
}
