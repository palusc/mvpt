import {
  ArrowUpRight,
  Clapperboard,
  Cpu,
  FolderOpen,
  Globe,
  HardDrive,
  RadioTower,
  Layers,
  LayoutDashboard,
  ListVideo,
  LogOut,
  MessageSquare,
  PlaySquare,
  Settings,
  Tv,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api, clearToken } from "./api/client";
import { LangCode, LANGUAGES, useI18n } from "./i18n";
import { useSettings } from "./useSettings";

export default function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const settings = useSettings();
  const { lang, setLang, t } = useI18n();
  const [openRequests, setOpenRequests] = useState(0);

  useEffect(() => {
    const loadCount = () => {
      api
        .requests()
        .then((list) => setOpenRequests(list.filter((r) => r.status === "OPEN").length))
        .catch(() => {});
    };
    loadCount();
    window.addEventListener("movpot:requests-updated", loadCount);
    return () => window.removeEventListener("movpot:requests-updated", loadCount);
  }, [location.pathname]);

  function logout() {
    clearToken();
    navigate("/login");
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-main">
            <span className="brand-icon">
              <Clapperboard size={18} />
            </span>
            <span>{settings.siteName}</span>
          </div>
          <span className="brand-sub">Admin</span>
        </div>

        <div className="nav-scroll">
          <div className="nav-group-label">Übersicht</div>
        <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <LayoutDashboard size={16} />
          <span>{t("navDashboard")}</span>
        </NavLink>
        <NavLink to="/requests" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <MessageSquare size={16} />
          <span>Anfragen</span>
          {openRequests > 0 && <span className="nav-badge">{openRequests}</span>}
        </NavLink>

        <div className="nav-group-label">Medien</div>
        <NavLink to="/libraries" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <FolderOpen size={16} />
          <span>{t("navLibraries")}</span>
        </NavLink>
        <NavLink to="/collections" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <Layers size={16} />
          <span>{t("navCollections")}</span>
        </NavLink>
        <NavLink to="/youtube" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <PlaySquare size={16} />
          <span>{t("navYouTube")}</span>
        </NavLink>

        <div className="nav-group-label">Programm</div>
        <NavLink to="/channels" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <Tv size={16} />
          <span>{t("navChannels")}</span>
        </NavLink>
        <NavLink to="/playlists" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <ListVideo size={16} />
          <span>{t("navPlaylists")}</span>
        </NavLink>
        <NavLink to="/iptv" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <RadioTower size={16} />
          <span>IPTV &amp; M3U</span>
        </NavLink>

        <div className="nav-group-label">System</div>
        <NavLink to="/users" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <Users size={16} />
          <span>{t("navUsers")}</span>
        </NavLink>
        <NavLink to="/optimizer" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <HardDrive size={16} />
          <span>Speicher & Docker</span>
        </NavLink>
        <NavLink to="/mcp" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <Cpu size={16} />
          <span>{t("navMcp")}</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
          <Settings size={16} />
          <span>{t("navSettings")}</span>
        </NavLink>
        </div>

        <div className="nav-footer">
          <div className="lang-picker" style={{ width: "100%", justifyContent: "space-between" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <Globe size={14} />
              <span>Language</span>
            </span>
            <select
              aria-label="Language"
              value={lang}
              onChange={(e) => setLang(e.target.value as LangCode)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <a className="nav-link" href="/">
            <ArrowUpRight size={16} />
            <span>
              {settings.siteName} {t("openViewer")}
            </span>
          </a>
          <button type="button" style={{ width: "100%" }} onClick={logout}>
            <LogOut size={15} />
            <span>{t("logout")}</span>
          </button>
        </div>
      </aside>
      <div className="main">
        <Outlet />
      </div>
    </div>
  );
}
