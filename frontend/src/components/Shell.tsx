import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  Bot,
  Boxes,
  Compass,
  Images,
  MessageSquare,
  Moon,
  Pin,
  PinOff,
  UserRound,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun
} from "lucide-react";

type ShellProps = {
  title: string;
  error: string | null;
  theme: "light" | "dark";
  onThemeToggle: () => void;
  children: ReactNode;
};

const navItems = [
  { to: "/explore", label: "探索", icon: Compass },
  { to: "/chat", label: "聊天", icon: MessageSquare },
  { to: "/characters", label: "角色卡", icon: Bot },
  { to: "/worldpacks", label: "世界", icon: Boxes },
  { to: "/assets", label: "素材库", icon: Images },
  { to: "/me", label: "我的", icon: UserRound },
  { to: "/presets", label: "预设", icon: SlidersHorizontal },
  { to: "/settings", label: "设置", icon: Settings }
];

const sidebarPinKey = "lumentale-sidebar-pinned";

export function Shell({ title, error, theme, onThemeToggle, children }: ShellProps) {
  const [pinned, setPinned] = useState(() => localStorage.getItem(sidebarPinKey) === "1");
  const [expanded, setExpanded] = useState(() => localStorage.getItem(sidebarPinKey) === "1");

  useEffect(() => {
    localStorage.setItem(sidebarPinKey, pinned ? "1" : "0");
    setExpanded(pinned);
  }, [pinned]);

  return (
    <div className={`app-shell ${expanded ? "sidebar-expanded" : "sidebar-collapsed"} ${pinned ? "sidebar-pinned" : ""}`}>
      <aside
        className="sidebar"
        onMouseEnter={() => setExpanded(true)}
        onMouseLeave={() => setExpanded(pinned)}
      >
        <div className="sidebar-brand-row">
          <Link className="brand nav-item brand-nav-item" to="/explore">
            <span className="nav-icon-shell brand-icon-shell">
              <span className="brand-mark">
                <Sparkles size={17} />
              </span>
            </span>
            <span className="brand-text">LumenTale</span>
          </Link>
          <button
            className="icon-button sidebar-pin-button"
            type="button"
            onClick={() => setPinned((current) => !current)}
            title={pinned ? "取消固定侧栏" : "固定侧栏"}
            aria-label={pinned ? "取消固定侧栏" : "固定侧栏"}
          >
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        </div>

        <nav className="nav-list">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} className="nav-item">
                <span className="nav-icon-shell">
                  <Icon size={18} />
                </span>
                <span className="nav-label">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <h1>{title}</h1>
          </div>
          <div className="topbar-actions">
            <button
              className="icon-button"
              title={theme === "dark" ? "切换浅色模式" : "切换暗夜模式"}
              onClick={onThemeToggle}
              aria-label={theme === "dark" ? "切换浅色模式" : "切换暗夜模式"}
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <span className="local-badge">本地运行</span>
          </div>
        </header>

        {error && <div className="error-banner">{error}</div>}
        {children}
      </main>
    </div>
  );
}

export function Avatar({ name, color, imageUrl }: { name: string; color?: string; imageUrl?: string }) {
  return (
    <div className="avatar" style={{ background: imageUrl ? "transparent" : color ?? "#8fb8c9" }}>
      {imageUrl ? <img src={imageUrl} alt="" /> : name.slice(0, 1)}
    </div>
  );
}

export function PageCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`page-card ${className}`}>{children}</section>;
}

export function EmptyState({ icon: Icon = Boxes, title }: { icon?: typeof Boxes; title: string }) {
  return (
    <div className="empty-state">
      <Icon size={28} />
      <p>{title}</p>
    </div>
  );
}
