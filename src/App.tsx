import { ChevronRight } from "lucide-react";
import { lazy, Suspense } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { CommandPalette } from "./app/CommandPalette";
import { additionalCommands, navigation, settingsLink, updatesLink } from "./app/navigation";
import { Appearance, useAppearance } from "./features/appearance/Appearance";
import { DateTimeContext } from "./features/appearance/dateTime";
import { NewProject, ProjectOverview, ProjectPage } from "./features/projects/ProjectPages";
import { DocumentPage, DocumentsList, NewNote } from "./features/documents/Documents";
import { PlanningEditor } from "./features/planning/PlanningEditors";
import { PlanningView } from "./features/planning/PlanningViews";
import { ICloudStatus } from "./features/icloud/ICloudStatus";
import { Projects } from "./features/projects/Projects";
import { Today } from "./features/workspace/Today";
import { Sessions } from "./features/workspace/Sessions";
import { Backups } from "./features/workspace/Backups";
import { Inbox } from "./features/organizer/Inbox";
import { Trash } from "./features/organizer/Trash";
import { Calendar } from "./features/organizer/Calendar";
import { UndoNotice } from "./features/organizer/Actions";
import { useCloudSync } from "./features/icloud/useCloudSync";
import { useUpdates } from "./features/updates/useUpdates";
import "./App.css";

const Grades = lazy(() => import("./features/grades/Grades").then((module) => ({ default: module.Grades })));
const CoursePage = lazy(() => import("./features/grades/Grades").then((module) => ({ default: module.CoursePage })));
const Updates = lazy(() => import("./features/updates/Updates").then((module) => ({ default: module.Updates })));

export default function App() {
  const appearance = useAppearance();
  const cloudSync = useCloudSync();
  const updates = useUpdates();
  const utilities = updates.version ? [settingsLink, updatesLink] : [settingsLink];
  const links = [...navigation, ...utilities];
  const { pathname, search } = useLocation();
  const current = links.find(({ path }) => pathname === path || pathname.startsWith(path + "/")) ?? navigation[0];

  return (
    <div className="workspace">
      <button className="skip-link" onClick={() => document.getElementById("page-title")?.focus()}>
        Aller au contenu
      </button>
      <aside className="sidebar">
        <div className="wordmark">
          <img className="brand-icon" src="/synapse.png" alt="" width={36} height={36} />
          <span>Synapse</span>
        </div>
        <CommandPalette commands={[...links, ...additionalCommands]} />
        <nav className="sidebar-navigation" aria-label="Navigation principale">
          <div className="sidebar-links">
            {navigation.map(({ path, label, icon: Icon }) => <NavLink className="navigation-link" key={path} to={path}>
              <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>)}
          </div>
          <div className="sidebar-utilities">
            {utilities.map(({ path, label, icon: Icon }) => {
              const hasUpdate = path === updatesLink.path && updates.state.kind !== "ready" && Boolean(updates.pendingUpdate);
              const name = hasUpdate ? "Mise à jour · nouvelle version disponible" : label;
              return <NavLink className="navigation-link sidebar-utility" key={path} to={path} aria-label={name} title={name}>
                <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
                {hasUpdate && <span className="update-dot" aria-hidden="true" />}
              </NavLink>;
            })}
          </div>
        </nav>
      </aside>
      <div className="main-area">
        <div className="path-bar" aria-hidden="true">
          <div className="path-bar-inner">
            <span>Espace de travail</span>
            <ChevronRight size={13} />
            <span>{current.label}</span>
          </div>
        </div>
        <main aria-labelledby="page-title">
          <UndoNotice />
          {pathname.startsWith("/reglages") && <nav className="settings-tabs" aria-label="Réglages">
            <NavLink className="navigation-link" to="/reglages" end>Apparence</NavLink>
            <NavLink className="navigation-link" to="/reglages/sauvegardes">Sauvegardes</NavLink>
            <NavLink className="navigation-link" to="/reglages/icloud">iCloud</NavLink>
            <NavLink className="navigation-link" to="/reglages/corbeille">Corbeille</NavLink>
          </nav>}
          <Suspense fallback={<p className="quiet-text" role="status">Chargement…</p>}>
            <DateTimeContext.Provider value={appearance.dateTime}>
              <Routes>
                <Route path="/aujourdhui" element={<Calendar />} />
                <Route path="/aujourdhui/a-faire" element={<Today />} />
                <Route path="/aujourdhui/boite" element={<Inbox />} />
                <Route path="/aujourdhui/calendrier" element={<Navigate to={{ pathname: "/aujourdhui", search }} replace />} />
                <Route path="/reglages/corbeille" element={<Trash />} />
                <Route path="/sessions" element={<Sessions />} />
                <Route path="/projets" element={<Projects />} />
                <Route path="/projets/nouveau" element={<NewProject />} />
                <Route path="/projets/:id/modifier" element={<ProjectPage edit />} />
                <Route path="/projets/:id" element={<ProjectPage />}>
                  <Route index element={<ProjectOverview />} />
                  <Route path="documents">
                    <Route index element={<DocumentsList />} />
                    <Route path="nouveau" element={<NewNote />} />
                    <Route path=":documentId" element={<DocumentPage />} />
                    <Route path=":documentId/modifier" element={<DocumentPage edit />} />
                  </Route>
                  <Route path="taches">
                    <Route index element={<PlanningView key="taches" section="taches" />} />
                    <Route path="nouveau" element={<PlanningEditor section="taches" />} />
                    <Route path=":itemId" element={<PlanningEditor section="taches" />} />
                  </Route>
                  <Route path="jalons">
                    <Route index element={<PlanningView key="jalons" section="jalons" />} />
                    <Route path="nouveau" element={<PlanningEditor section="jalons" />} />
                    <Route path=":itemId" element={<PlanningEditor section="jalons" />} />
                  </Route>
                </Route>
                <Route path="/notes" element={<Grades />} />
                <Route path="/notes/:courseId" element={<CoursePage />} />
                {updates.version && <Route path={updatesLink.path} element={<Updates updates={updates} />} />}
                <Route path="/reglages" element={<Appearance {...appearance} />} />
                <Route path="/reglages/sauvegardes" element={<Backups />} />
                <Route path="/reglages/icloud" element={<ICloudStatus {...cloudSync} />} />
                <Route path="/icloud" element={<Navigate to="/reglages/icloud" replace />} />
                <Route path="*" element={<Navigate to="/aujourdhui" replace />} />
              </Routes>
            </DateTimeContext.Provider>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
