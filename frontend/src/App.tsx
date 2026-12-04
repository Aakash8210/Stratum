import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { WorkspaceSkeleton } from "./components/ObsidianSkeleton";
import { ProjectsPage } from "./features/projects/ProjectsPage";

const LandingPage = lazy(() =>
  import("./features/landing/LandingPage").then((m) => ({ default: m.LandingPage }))
);
const ProjectWorkspacePage = lazy(() =>
  import("./features/experiments/ProjectWorkspacePage").then((m) => ({
    default: m.ProjectWorkspacePage,
  }))
);
const ArchitectureDesignerPage = lazy(() =>
  import("./features/designer/ArchitectureDesignerPage").then((m) => ({
    default: m.ArchitectureDesignerPage,
  }))
);
const OptimizationPage = lazy(() =>
  import("./features/optimization/OptimizationPage").then((m) => ({
    default: m.OptimizationPage,
  }))
);
const ReportsPage = lazy(() =>
  import("./features/reports/ReportsPage").then((m) => ({ default: m.ReportsPage }))
);
const MLWorkspacePage = lazy(() =>
  import("./features/ml/MLWorkspacePage").then((m) => ({ default: m.MLWorkspacePage }))
);

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<WorkspaceSkeleton />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<ProjectsPage />} />
            <Route path="overview" element={<LandingPage />} />
            <Route path="projects/:projectId" element={<ProjectWorkspacePage />} />
            <Route path="projects/:projectId/designer" element={<ArchitectureDesignerPage />} />
            <Route path="projects/:projectId/optimize" element={<OptimizationPage />} />
            <Route path="projects/:projectId/reports" element={<ReportsPage />} />
            <Route path="architecture" element={<ArchitectureDesignerPage />} />
            <Route path="ml" element={<MLWorkspacePage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
