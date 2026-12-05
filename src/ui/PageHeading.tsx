import type { ReactNode } from "react";

export function PageHeading({ title, description, children, level = 1, headingId = "page-title" }: {
  title: string;
  description?: string;
  children?: ReactNode;
  level?: 1 | 2;
  headingId?: string;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <header className="page-heading">
      <div>
        <Heading id={headingId} tabIndex={-1}>{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </header>
  );
}
