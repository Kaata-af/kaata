import { createContext, useContext, type ReactNode } from "react";
export const WorkspaceBookName = createContext("");

export function WorkspaceHeader({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  const book = useContext(WorkspaceBookName);
  return (
    <header className="workspace-header">
      <h1 id={id}>
        {book && (
          <span className="workspace-current-book">
            <bdi>{book}</bdi>
          </span>
        )}
        {title}
      </h1>
      {children}
      {hint && <p>{hint}</p>}
    </header>
  );
}
