import { api } from "@renderer/api";
import React, { useState } from "react";
import { motion } from "framer-motion";
import { Shield, AlertTriangle, RefreshCw, ExternalLink } from "lucide-react";
import { Button } from "../../../components/UI/buttons/Button";
import { UpdaterCard } from "../../updater";
import PrivacyPolicyModal from "../../../components/Modals/PrivacyPolicyModal";
import { BentoCard, SectionHeading } from "./SharedComponents";
export const AboutSettingsTab: React.FC = () => {
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const handleLogout = async () => {
    if (
      !confirm(
        "Clear saved accounts and settings? Sentra keeps a local recovery copy of the current encrypted configuration. Existing Roblox clients, installations, and logs are not deleted.",
      )
    )
      return;
    try {
      const res = await api.logout();
      if (res && res.success) {
        try {
          localStorage.removeItem("onboarding-storage-v3");
          localStorage.removeItem("onboarding-storage");
        } catch {}
        window.location.reload();
      } else {
        alert("Logout failed: " + (res?.message || "Unknown error"));
      }
    } catch (err) {
      alert(
        "Logout error: " + (err instanceof Error ? err.message : String(err)),
      );
    }
  };
  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
      >
        <div className="grid grid-cols-1 gap-4 @xl/settings:grid-cols-2">
          <SectionHeading label="Application" />

          <BentoCard
            colSpan={2}
            icon={<RefreshCw size={16} />}
            title="Updates"
            description="Check for and install the latest version of Sentra."
          >
            <UpdaterCard />
          </BentoCard>

          <SectionHeading label="Legal & Data" />

          <BentoCard
            colSpan={1}
            icon={<Shield size={16} />}
            title="Privacy Policy"
            description="Read about how we handle your data."
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setIsPrivacyModalOpen(true)}
              className="w-full gap-2"
            >
              <ExternalLink size={14} />
              View Privacy Policy
            </Button>
          </BentoCard>

          <BentoCard
            colSpan={1}
            icon={<AlertTriangle size={16} />}
            title="Clear Local Data"
            description="Clear accounts and settings, keep a recovery copy, and return to setup."
            accent="danger"
          >
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={handleLogout}
              className="w-full gap-2"
            >
              <AlertTriangle size={14} />
              Clear Data & Logout
            </Button>
          </BentoCard>
        </div>
      </motion.div>

      <PrivacyPolicyModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
      />
    </>
  );
};
