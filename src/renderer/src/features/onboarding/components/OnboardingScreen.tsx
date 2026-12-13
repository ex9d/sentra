import { api } from "@renderer/api";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  ChevronRight,
  Download,
  Lock,
  LucideIcon,
  Sparkles,
  User,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import appIcon from "../../../../../../assets/branding/256x256.png";
import {
  OnboardingStep,
  useIsFirstLaunch,
  useOnboardingStore,
} from "../stores/useOnboardingStore";
import AddAccountStep from "./AddAccountStep";
import InstallationStep from "./NativeInstallationStep";
import NotificationsStep from "./NotificationsStep";
import PinSetupStep from "./PinSetupStep";
const STEPS: {
  id: OnboardingStep;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "welcome", label: "Welcome", icon: Sparkles },
  { id: "account", label: "Account", icon: User },
  { id: "pin", label: "Security", icon: Lock },
  { id: "installation", label: "Install", icon: Download },
  { id: "notifications", label: "Notifications", icon: Bell },
];
const OnboardingScreen: React.FC = () => {
  const {
    currentStep,
    setCurrentStep,
    skipStep,
    completeOnboarding,
    initializeFirstLaunch,
  } = useOnboardingStore();
  const isFirstLaunch = useIsFirstLaunch();
  const [showWelcomeContent, setShowWelcomeContent] = useState(false);
  useEffect(() => {
    api.focusWindow();
    initializeFirstLaunch();
  }, [initializeFirstLaunch]);
  useEffect(() => {
    if (currentStep === "welcome") {
      const delay = isFirstLaunch ? 0 : 1500;
      const timer = setTimeout(() => setShowWelcomeContent(true), delay);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [currentStep, isFirstLaunch]);
  const currentStepIndex = STEPS.findIndex((s) => s.id === currentStep);
  const goToNextStep = () => {
    const nextIndex = currentStepIndex + 1;
    if (nextIndex < STEPS.length) {
      setCurrentStep(STEPS[nextIndex].id);
    } else {
      completeOnboarding();
    }
  };
  const handleSkip = (step: OnboardingStep) => {
    skipStep(step);
    goToNextStep();
  };
  const handleComplete = () => {
    goToNextStep();
  };
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.5 }}
      className="fixed inset-0 z-system flex flex-col items-center justify-center bg-[var(--color-app-bg)] overflow-hidden"
    >
      <div className="absolute inset-0 bg-gradient-to-br from-[var(--color-surface-strong)] via-[var(--color-app-bg)] to-[var(--color-surface-strong)]" />

      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <motion.div
          className="absolute w-[600px] h-[600px] rounded-full bg-[var(--accent-color)]/5 blur-3xl"
          initial={{ x: "-50%", y: "-50%", top: "50%", left: "50%" }}
          animate={{
            scale: [1, 1.2, 1],
            opacity: [0.3, 0.5, 0.3],
          }}
          transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
        />
      </div>

      <AnimatePresence>
        {currentStep !== "welcome" && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="absolute top-8 left-0 right-0 flex justify-center z-10"
          >
            <div className="flex items-center gap-2">
              {STEPS.slice(1).map((step, index) => {
                const stepIndex = index + 1;
                const isActive = currentStep === step.id;
                const isCompleted = currentStepIndex > stepIndex;
                return (
                  <React.Fragment key={step.id}>
                    <motion.div
                      className={`flex items-center justify-center w-8 h-8 rounded-full border-2 transition-colors ${
                        isActive
                          ? "border-[var(--accent-color)] bg-[var(--accent-color)]/20 text-[var(--accent-color-text)]"
                          : isCompleted
                            ? "border-emerald-500 bg-emerald-500/20 text-emerald-500"
                            : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-muted)]"
                      }`}
                      whileHover={{ scale: 1.1 }}
                    >
                      <step.icon size={14} />
                    </motion.div>
                    {index < STEPS.length - 2 && (
                      <div
                        className={`w-8 h-0.5 transition-colors ${
                          isCompleted
                            ? "bg-emerald-500"
                            : "bg-[var(--color-surface-hover)]"
                        }`}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative z-10 w-full max-w-md px-6 min-h-screen flex items-center justify-center">
        <AnimatePresence mode="wait">
          {currentStep === "welcome" && (
            <motion.div
              key="welcome"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.3 }}
              className="flex flex-col items-center w-full"
            >
              <motion.div
                className="mb-8"
                initial={{ scale: 0, rotate: -180 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{
                  type: "spring",
                  stiffness: 200,
                  damping: 20,
                  delay: 0.2,
                }}
              >
                <div className="w-24 h-24 rounded-2xl overflow-hidden shadow-2xl shadow-[var(--accent-color)]/30">
                  <motion.img
                    src={appIcon}
                    alt="Sentra"
                    initial={{ opacity: 0, scale: 0.5 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: 0.5, duration: 0.3 }}
                    className="w-full h-full object-cover"
                  />
                </div>
              </motion.div>

              <motion.h1
                className="text-4xl font-black text-[var(--color-text-primary)] mb-2"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.6 }}
              >
                Sentra
              </motion.h1>

              <motion.p
                className="text-[var(--color-text-muted)] text-lg mb-8"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.8 }}
              >
                Best all-in-one Roblox account manager.
              </motion.p>

              <AnimatePresence>
                {showWelcomeContent && (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="w-full space-y-6"
                  >
                    <div className="space-y-3">
                      {[
                        { icon: User, text: "Manage multiple Roblox accounts" },
                        {
                          icon: Download,
                          text: "Control your Roblox versions",
                        },
                        { icon: Lock, text: "Keep your accounts secure" },
                      ].map((item, index) => (
                        <motion.div
                          key={index}
                          initial={{ opacity: 0, x: -20 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: 0.1 * index }}
                          className="flex items-center gap-3 text-[var(--color-text-secondary)]"
                        >
                          <div className="w-8 h-8 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center">
                            <item.icon
                              size={16}
                              className="text-[var(--accent-color-text)]"
                            />
                          </div>
                          <span className="text-sm">{item.text}</span>
                        </motion.div>
                      ))}
                    </div>

                    <motion.button
                      onClick={goToNextStep}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.4 }}
                      className="pressable w-full flex items-center justify-center gap-2 bg-[var(--accent-color)] hover:bg-[var(--accent-color-muted)] text-[var(--accent-color-foreground)] font-bold py-4 rounded-xl transition-colors border border-[var(--accent-color-border)] shadow-[0_10px_40px_var(--accent-color-shadow)]"
                    >
                      <div className="flex items-center justify-center gap-2 pl-5">
                        <span>Get Started</span>
                        <ChevronRight size={20} />
                      </div>
                    </motion.button>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {currentStep === "pin" && (
            <motion.div
              key="pin"
              initial={{ opacity: 0, x: 50 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -50 }}
              transition={{ duration: 0.3 }}
              className="bg-[var(--color-app-bg)] border border-[var(--color-border)] rounded-2xl p-6 shadow-2xl w-full"
            >
              <PinSetupStep onComplete={handleComplete} />
            </motion.div>
          )}

          {currentStep === "account" && (
            <motion.div
              key="account"
              initial={{ opacity: 0, x: 50 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -50 }}
              transition={{ duration: 0.3 }}
              className="bg-[var(--color-app-bg)] border border-[var(--color-border)] rounded-2xl p-6 shadow-2xl w-full"
            >
              <AddAccountStep
                onAccountAdded={handleComplete}
                onSkip={() => handleSkip("account")}
              />
            </motion.div>
          )}

          {currentStep === "installation" && (
            <motion.div
              key="installation"
              initial={{ opacity: 0, x: 50 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -50 }}
              transition={{ duration: 0.3 }}
              className="bg-[var(--color-app-bg)] border border-[var(--color-border)] rounded-2xl p-6 shadow-2xl w-full"
            >
              <InstallationStep
                onComplete={handleComplete}
                onSkip={() => handleSkip("installation")}
              />
            </motion.div>
          )}

          {currentStep === "notifications" && (
            <motion.div
              key="notifications"
              initial={{ opacity: 0, x: 50 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -50 }}
              transition={{ duration: 0.3 }}
              className="bg-[var(--color-app-bg)] border border-[var(--color-border)] rounded-2xl p-6 shadow-2xl w-full"
            >
              <NotificationsStep onComplete={completeOnboarding} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div
        className="absolute top-0 left-0 right-0 h-[45px]"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      />
    </motion.div>
  );
};
export default OnboardingScreen;
