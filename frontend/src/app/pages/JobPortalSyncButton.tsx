import { useState } from "react";
import { RefreshCw, Check } from "lucide-react";
import API from "../services/api";

const JOB_API = "https://api.sarthi360.in/api/jobinvoice";
const FRANCHISEE_API = "https://api.sarthi360.in/franchisee";

type MetricKey = "cv" | "nvites" | "jobs";

// Same rules as the alert message
const RULES = {
  cv: { label: "CV Access", block: 1000, rate: 10 },
  nvites: { label: "NVites", block: 10000, rate: 0.5 },
  jobs: { label: "Job Postings", block: 100, rate: 50 },
};

async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Job portal request failed (${res.status})`);
  return res.json();
}

const clean = (v: unknown) => String(v || "").trim().toLowerCase();

export default function JobPortalSyncButton({ alert: a, metric }: { alert: any; metric: MetricKey }) {
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState(false);

  const handleSync = async () => {
    const rule = RULES[metric];
    const used = a[`${metric}_usage`] || 0;
    const limit =
      metric === "jobs"
        ? a.jobs_limit || 0
        : (a[`${metric}_limit_base`] || 0) + (a[`topup_${metric}_total`] || 0);
    const overUse = Math.max(0, used - limit);

    if (overUse === 0) {
      window.alert(`No extra usage in ${rule.label}, so there is nothing to sync.`);
      return;
    }

    const amount = Math.ceil(overUse / rule.block) * rule.block * rule.rate;

    try {
      setSyncing(true);

      // 1. Find the franchisee in the job portal
      const list = await getJson(FRANCHISEE_API);
      const find = (name: string) =>
        list.find((f: any) => clean(f.nameAsPerAgreement) === clean(name));

      let franchisee = find(a.partner_name) || find(a.team_name);
      if (!franchisee) {
        const typed = window.prompt(
          "Franchisee not matched. Enter the name exactly as per agreement:",
          a.partner_name || a.team_name
        );
        if (!typed) return;
        franchisee = find(typed);
        if (!franchisee) throw new Error(`"${typed}" was not found in the job portal.`);
      }

      const name = franchisee.nameAsPerAgreement;
      const encoded = encodeURIComponent(name);
      const details = await getJson(`${FRANCHISEE_API}/name/${encoded}`);

      // 2. Stop duplicate entries
      const fyStart = String(a.financial_year).split("-")[0];
      const history = await getJson(`${JOB_API}/franchisee/${encoded}`);
      const billNo = window
        .prompt("Enter Bill No (keep PENDING if the bill is not raised yet):", "PENDING")
        ?.trim();
      if (!billNo) return;
      if (billNo !== "PENDING" && history.some((h: any) => clean(h.billNo) === clean(billNo))) {
        window.alert("This Bill No is already in the job portal.");
        return;
      }
      const earlier = history.filter(
        (h: any) => h.paymentStatus === "Extra Usage" && String(h.costYearwise) === fyStart
      ).length;

      const missing = [
        !details.nameOfFranchiseeOwner && "Franchisee Owner name",
        !details.teamLeaderName && "Team Leader name",
      ].filter(Boolean);
      if (missing.length > 0) {
        throw new Error(`Please add ${missing.join(" and ")} in the franchisee data of "${name}", then sync again.`);
      }

      if (
        !window.confirm(
          `Send to Job Portal?\n\n${name}\n${rule.label} extra usage\nAmount: Rs ${amount.toLocaleString("en-IN")} + GST\nBill No: ${billNo}${earlier ? `\n\nWarning: ${earlier} Extra Usage entry(ies) already exist for this year.` : ""}`
        )
      )
        return;

      // 3. Create the entry
      const fields: Record<string, string> = {
        kindlyShareName: name,
        contactPerson: details.nameOfFranchiseeOwner,
        nameOfTeamLeader: details.teamLeaderName,
        doYouHaveGstNo: clean(details.gstStatus) === "yes" ? "Yes" : "No",
        gstNo: details.gstNumber || details.gstNo || "",
        paymentStatus: "Extra Usage",
        detailsOfJobPortal: JSON.stringify(["Naukri"]),
        noOfLoginForNaukri: JSON.stringify(["1"]),
        costOfPortal: JSON.stringify([String(amount)]),
        totalCostOfPortal: String(amount),
        costYearwise: fyStart,
        billDate: new Date().toLocaleDateString("en-CA"),
        billNo,
      };
      const res = await fetch(JOB_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Save failed (${res.status})`);

      setSynced(true);

      const mail = await fetch(`${API}/alerts/job-portal-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          franchisee: name,
          usage_type: rule.label,
          amount,
          bill_no: billNo,
          financial_year: a.financial_year,
        }),
      })
        .then((r) => r.json())
        .catch(() => ({ status: "error" }));

      window.alert(
        mail.status === "success"
          ? "Entry added to Job Portal and email sent to Rushali."
          : `Entry added to Job Portal, but the email was NOT sent. ${mail.message || ""}`
      );
    } catch (err: any) {
      window.alert(`Sync failed: ${err.message}`);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleSync}
      disabled={syncing || synced}
      className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition border bg-purple-600 text-white border-purple-600 hover:bg-purple-700 disabled:opacity-60"
    >
      {synced ? <Check className="w-4 h-4" /> : <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`} />}
      {synced ? "Synced" : syncing ? "Syncing..." : "Rushali and Job Portal Sync"}
    </button>
  );
}