import type { ReactNode } from "react";
import { DashboardLayout } from "../Hoi/HoiDashboard";
import TeacherSidebar from "../Teachers/TeacherSidebar";
import { getUser } from "../api/authApi";

interface Props {
  title: string;
  subtitle?: string; // shown in the teacher header
  children: ReactNode;
  activeKey?: string; // HOI menu item to highlight when the URL is not in that menu
}

/** For pages shared by staff: HOI and Deputy get the HOI sidebar, teachers get the teacher sidebar. */
export default function RoleLayout({ title, subtitle, children, activeKey }: Props) {
  const user = getUser();
  const role = user?.role;

  if (role === "HOI" || role === "DEPUTY") {
    return (
      <DashboardLayout
        role={role}
        user={{
          name: user?.name || "School leader",
          roleLabel: role === "HOI" ? "HOI" : "Deputy",
        }}
        title={title}
        activeKey={activeKey}
      >
        {children}
      </DashboardLayout>
    );
  }

  return (
    <div className="tt-shell ss-shell" style={{ display: "grid", background: "var(--ss-canvas)" }}>
      <TeacherSidebar />
      <div className="ss-main">
        <header className="ss-header">
          <div className="ss-h-title">
            <p className="ss-h-name">{title}</p>
            {subtitle && <span>{subtitle}</span>}
          </div>
        </header>
        <main className="ss-content">{children}</main>
      </div>
    </div>
  );
}