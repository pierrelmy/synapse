import { ArrowLeft, FileText, Flag, LayoutList, ListChecks } from "lucide-react";
import { NavLink, Link } from "react-router-dom";

export function BackLink({ to, label }: { to: string; label: string }) {
  return <Link className="back-link" to={to}><ArrowLeft size={15} aria-hidden="true" />{label}</Link>;
}

export function ProjectNavigation({ projectId }: { projectId: string }) {
  const root = `/projets/${projectId}`;
  return (
    <nav className="project-navigation" aria-label="Navigation du projet">
      <NavLink to={root} end><LayoutList size={15} aria-hidden="true" /> Aperçu</NavLink>
      <NavLink to={root + "/documents"}><FileText size={15} aria-hidden="true" /> Documents</NavLink>
      <NavLink to={root + "/taches"}><ListChecks size={15} aria-hidden="true" /> Tâches</NavLink>
      <NavLink to={root + "/jalons"}><Flag size={15} aria-hidden="true" /> Jalons</NavLink>
    </nav>
  );
}
