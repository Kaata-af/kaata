import * as Popover from "@radix-ui/react-popover";
import { Check } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { PHONE, useMedia } from "./use-media";
import "./MenuSheet.css";

// A row's own menu button is a stop for Tab, not one of the choices.
const CHOICES = "button:enabled:not(.nav-row-actions), a[href], input";

// Radix skips links when it looks for the first choice, because a dialog can
// have them in its text. In a menu a link is a choice like the others.
function startAtLink(event: Event) {
  const first = (event.target as HTMLElement).querySelector<HTMLElement>(CHOICES);
  if (!first?.matches("a")) return;
  event.preventDefault();
  first.focus();
}

// Native buttons retain their Tab order. Arrow keys also move through a long
// list without changing the current choice until Enter or Space.
function stepThrough(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const field = event.target as HTMLElement;
  if (field.matches("input[type='date'], select, textarea")) return;
  // A menu that opened from this one answers for itself.
  if (!event.currentTarget.contains(field)) return;
  const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(CHOICES));
  if (!options.length) return;
  event.preventDefault();
  const offset = event.key === "ArrowDown" ? 1 : -1;
  const passed = options.filter(
    (option) =>
      option === field || option.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).length;
  const position = passed || offset === 1 ? passed - 1 : 0;
  options[(position + offset + options.length) % options.length].focus();
}

export function usePanel(onNavigate?: () => void) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  function change(next: boolean) {
    // Only the open modal dialog can receive input, so its menus live in it.
    if (next) setContainer(button.current?.closest("dialog") ?? null);
    setOpen(next);
  }
  function dismiss() {
    // Give the next dialog a stable return target before this panel unmounts.
    button.current?.focus({ preventScroll: true });
    setOpen(false);
  }
  function leave() {
    dismiss();
    onNavigate?.();
  }
  return { open, change, button, container, dismiss, leave };
}
export type Panel = ReturnType<typeof usePanel>;

// A popover beside its button on wide screens. Phones get the same content as
// a sheet from the bottom edge, which can also be dragged down to close.
export function MenuSheet({
  label,
  panel,
  trigger,
  side = "bottom",
  align = "end",
  className = "",
  onOpenAutoFocus = startAtLink,
  children,
}: {
  label: string;
  panel: Panel;
  trigger: ReactNode;
  side?: "bottom" | "left" | "right";
  align?: "start" | "end";
  className?: string;
  onOpenAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  const { isRTL } = useI18n();
  const phone = useMedia(PHONE);
  return (
    <Popover.Root open={panel.open} onOpenChange={panel.change} modal={phone}>
      {trigger}
      <Popover.Portal container={panel.container}>
        <Popover.Content
          className={`nav-popover ${className}`}
          dir={isRTL ? "rtl" : "ltr"}
          aria-label={label}
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={8}
          onKeyDown={stepThrough}
          onEscapeKeyDown={(event) => {
            // Escape closes this menu first, then the dialog behind it.
            event.preventDefault();
            panel.dismiss();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // A sheet holds the focus until it is gone. Hand it back to the
            // button, unless the choice opened a dialog that has it now.
            if (phone && document.activeElement === document.body)
              panel.button.current?.focus({ preventScroll: true });
          }}
          onOpenAutoFocus={onOpenAutoFocus}
        >
          <div className="sheet-grip" aria-hidden="true" />
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function ActionMenu({
  label,
  icon,
  text,
  count = 0,
  disabled,
  className = "",
  menuClassName,
  align,
  children,
}: {
  label: string;
  icon: ReactNode;
  text?: string;
  // How many choices differ from the usual ones.
  count?: number;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
  align?: "start" | "end";
  children: (close: () => void) => ReactNode;
}) {
  const panel = usePanel();
  return (
    <MenuSheet
      label={label}
      panel={panel}
      align={align}
      className={menuClassName}
      trigger={
        <Popover.Trigger asChild>
          <button
            type="button"
            ref={panel.button}
            className={`workspace-button ${text ? "" : "icon-only"} ${className}`}
            aria-label={count ? `${label} · ${count}` : label}
            title={text ? undefined : label}
            disabled={disabled}
          >
            {icon}
            {text && <span className="workspace-button-text">{text}</span>}
            {count > 0 && <span className="workspace-count">{count}</span>}
          </button>
        </Popover.Trigger>
      }
    >
      {children(panel.dismiss)}
    </MenuSheet>
  );
}

export function MenuChoices({
  title,
  value,
  options,
  onChange,
}: {
  title: string;
  value: string;
  options: readonly { value: string; label: ReactNode }[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="nav-menu-group" role="group" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          className="nav-menu-row"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          <span className="nav-menu-text" dir="auto">
            {option.label}
          </span>
          {option.value === value && <Check />}
        </button>
      ))}
    </div>
  );
}
