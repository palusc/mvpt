import { Navigate, Route, Routes } from "react-router-dom";
import { getToken } from "./api/client";
import { LanguageProvider } from "./i18n";
import Layout from "./Layout";
import ChannelsPage from "./pages/ChannelsPage";
import CollectionsPage from "./pages/CollectionsPage";
import DashboardPage from "./pages/DashboardPage";
import IptvPage from "./pages/IptvPage";
import LibrariesPage from "./pages/LibrariesPage";
import LoginPage from "./pages/LoginPage";
import McpPage from "./pages/McpPage";
import OptimizerPage from "./pages/OptimizerPage";
import PlaylistsPage from "./pages/PlaylistsPage";
import RequestsPage from "./pages/RequestsPage";
import SettingsPage from "./pages/SettingsPage";
import UsersPage from "./pages/UsersPage";
import YouTubePage from "./pages/YouTubePage";
import { useSettings } from "./useSettings";

function RequireAuth({ children }: { children: JSX.Element }) {
  if (!getToken()) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const settings = useSettings();
  return (
    <LanguageProvider serverDefault={settings.language}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/"
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="requests" element={<RequestsPage />} />
          <Route path="libraries" element={<LibrariesPage />} />
          <Route path="collections" element={<CollectionsPage />} />
          <Route path="channels" element={<ChannelsPage />} />
          <Route path="iptv" element={<IptvPage />} />
          <Route path="playlists" element={<PlaylistsPage />} />
          <Route path="youtube" element={<YouTubePage />} />
          <Route path="optimizer" element={<OptimizerPage />} />
          <Route path="mcp" element={<McpPage />} />
          <Route path="users" element={<UsersPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </LanguageProvider>
  );
}
