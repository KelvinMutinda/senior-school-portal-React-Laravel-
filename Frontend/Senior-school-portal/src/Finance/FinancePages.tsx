import { DashboardLayout } from "../Hoi/HoiDashboard";
import { getUser } from "../api/authApi";
import FeeStructure from "./FeeStructure";

const financeUser = () => ({ name: getUser()?.name || "Finance Officer", roleLabel: "Finance" });

export function FeeStructurePage() {
  return (
    <DashboardLayout role="FINANCE" user={financeUser()} title="Fee Structure">
      <FeeStructure />
    </DashboardLayout>
  );
}

export function InvoicesPage() {
  return (
    <DashboardLayout role="FINANCE" user={financeUser()} title="Invoices">
      <article className="ss-card ss-panel">
        <header><h3>Invoices</h3></header>
        <p className="ss-empty">No invoices to show. Invoice generation has not been connected.</p>
      </article>
    </DashboardLayout>
  );
}