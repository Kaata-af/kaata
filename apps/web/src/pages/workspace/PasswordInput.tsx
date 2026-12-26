import { Eye, EyeOff } from "lucide-react";
import { useId, useState, type InputHTMLAttributes } from "react";
import { useI18n } from "../../lib/i18n";
import { emailAuthCopy } from "./email-auth-copy";
import "./PasswordInput.css";

type PasswordProps = InputHTMLAttributes<HTMLInputElement>;

/** The same with its label, and a line of help. */
export function PasswordField({
  label,
  help,
  ...input
}: PasswordProps & { label: string; help?: string }) {
  const id = useId();
  return (
    <div className="password-field">
      <label htmlFor={id}>{label}</label>
      <PasswordInput
        id={id}
        required
        aria-describedby={help ? `${id}-help` : undefined}
        {...input}
      />
      {help && <small id={`${id}-help`}>{help}</small>}
    </div>
  );
}

/** A password, with a button that shows it. */
export function PasswordInput(props: PasswordProps) {
  const { lang } = useI18n();
  const c = emailAuthCopy[lang];
  const [visible, setVisible] = useState(false);
  const Show = visible ? EyeOff : Eye;
  const label = visible ? c.hidePassword : c.showPassword;
  return (
    <div className="password-input" dir="ltr">
      <input {...props} type={visible ? "text" : "password"} dir="ltr" />
      <button
        type="button"
        disabled={props.disabled}
        aria-pressed={visible}
        aria-label={label}
        title={label}
        onClick={() => setVisible((value) => !value)}
      >
        <Show aria-hidden="true" />
      </button>
    </div>
  );
}
