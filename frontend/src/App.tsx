import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { ArchitectureDesignerPage } from "./features/designer/ArchitectureDesignerPage";
import { ProjectWorkspacePage } from "./features/experiments/ProjectWorkspacePage";
import { ProjectsPage } from "./features/projects/ProjectsPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<ProjectsPage />} />
          <Route path="projects/:projectId" element={<ProjectWorkspacePage />} />
          <Route path="projects/:projectId/designer" element={<ArchitectureDesignerPage />} />
          <Route path="architecture" element={<ArchitectureDesignerPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
