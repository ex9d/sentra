import type { StorageStatus } from "@renderer/api/native";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Lock } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ClipboardEvent,
} from "react";

interface PinLockScreenProps {
  status?: StorageStatus;
  checking?: boolean;
  busy: boolean;
  error: string | null;
  onUnlock: (secret: string) => Promise<void>;
}

export default function PinLockScreen({
  status,
  checking = false,
  busy,
  error,
  onUnlock,
}: PinLockScreenProps) {
  const [pin, setPin] = useState<string[]>(Array(6).fill(""));
  const [passwordMode, setPasswordMode] = useState(false);
  const [password, setPassword] = useState("");
  const [shake, setShake] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const lastVerifiedPin = useRef("");
  const lockoutSeconds = status?.lockoutSeconds ?? 0;
  const remainingAttempts = status?.remainingAttempts ?? 5;
  const isLocked = lockoutSeconds > 0;
  const disabled = checking || busy || isLocked;
  const feedback = isLocked
    ? "Too many failed attempts. Please wait."
    : error && remainingAttempts < 5
      ? `Incorrect ${passwordMode ? "password" : "PIN"}. ${remainingAttempts} ${remainingAttempts === 1 ? "attempt remaining!" : "attempts remaining."}`
      : error;

  useEffect(() => {
    if (!checking && !isLocked && !passwordMode) inputRefs.current[0]?.focus();
  }, [checking, isLocked, passwordMode]);

  useEffect(() => {
    if (!error) return;
    setShake(true);
    const timer = window.setTimeout(() => {
      setShake(false);
      setPin(Array(6).fill(""));
      setPassword("");
      lastVerifiedPin.current = "";
      if (!isLocked && !passwordMode) inputRefs.current[0]?.focus();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [error, isLocked, passwordMode]);

  useEffect(() => {
    const secret = pin.join("");
    if (
      secret.length !== 6 ||
      disabled ||
      passwordMode ||
      secret === lastVerifiedPin.current
    )
      return;
    lastVerifiedPin.current = secret;
    void onUnlock(secret);
  }, [pin, disabled, passwordMode, onUnlock]);

  const changeDigit = (index: number, value: string) => {
    if (disabled || !/^\d?$/.test(value)) return;
    setPin((previous) =>
      previous.map((digit, position) => (position === index ? value : digit)),
    );
    if (value && index < 5) inputRefs.current[index + 1]?.focus();
  };

  const handleKeyDown = (
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (disabled) return;
    if (event.key === "Backspace") {
      event.preventDefault();
      const target = !pin[index] && index > 0 ? index - 1 : index;
      changeDigit(target, "");
      inputRefs.current[target]?.focus();
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < 5) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const pasteDigits = (
    index: number,
    event: ClipboardEvent<HTMLInputElement>,
  ) => {
    event.preventDefault();
    if (disabled) return;
    const digits = event.clipboardData.getData("text").trim();
    if (!/^\d+$/.test(digits)) return;
    const values = digits.slice(0, 6 - index).split("");
    setPin((previous) =>
      previous.map((digit, position) => values[position - index] ?? digit),
    );
    inputRefs.current[Math.min(index + values.length, 5)]?.focus();
  };

  const formatTime = (seconds: number) =>
    `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, "0")}`;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.1, filter: "blur(10px)" }}
      transition={{ duration: 0.5, ease: "easeInOut" }}
      className="fixed inset-0 z-system flex items-center justify-center bg-black"
      aria-busy={busy || checking}
    >
      <div className="absolute inset-0 bg-gradient-to-br from-neutral-900 via-black to-neutral-900" />
      {checking ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="relative z-10 flex flex-col items-center"
        >
          <div className="mb-4 p-4 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)]">
            <Lock className="w-8 h-8 text-[var(--color-text-secondary)]" />
          </div>
          <p role="status" className="text-[var(--color-text-muted)] text-sm">
            Checking security status...
          </p>
        </motion.div>
      ) : (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="relative z-10 flex flex-col items-center w-full max-w-md px-4"
        >
          <motion.div
            className={`mb-6 p-4 rounded-full border ${isLocked ? "bg-red-900/20 border-red-800" : "bg-[var(--color-surface)] border-[var(--color-border)]"}`}
            initial={{ y: -20 }}
            animate={{ y: 0 }}
            transition={{ delay: 0.1 }}
          >
            {isLocked ? (
              <AlertTriangle className="w-8 h-8 text-red-500" />
            ) : (
              <Lock className="w-8 h-8 text-[var(--color-text-secondary)]" />
            )}
          </motion.div>
          <motion.h1
            className="text-2xl font-bold text-[var(--color-text-primary)] mb-2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
          >
            {isLocked
              ? "Account Locked"
              : passwordMode
                ? "Enter Password"
                : "Enter PIN"}
          </motion.h1>
          <motion.p
            className="text-[var(--color-text-muted)] text-sm mb-8 text-center max-w-xs"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.3 }}
          >
            {isLocked
              ? `Too many failed attempts. Try again in ${formatTime(lockoutSeconds)}`
              : passwordMode
                ? "Enter your master password to unlock"
                : "Enter your 6-digit PIN to unlock"}
          </motion.p>
          {passwordMode ? (
            <form
              className="w-full max-w-xs mb-6 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!disabled && password) void onUnlock(password);
              }}
            >
              <input
                aria-label="Master password"
                autoFocus
                required
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={disabled}
                className="w-full h-12 px-4 rounded-lg border-2 border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--accent-color)] transition-all disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={disabled}
                className="w-full px-4 py-2 text-sm font-medium text-[var(--accent-color-foreground)] bg-[var(--accent-color)] hover:bg-[var(--accent-color-muted)] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors"
              >
                {busy ? "Unlocking..." : "Unlock"}
              </button>
            </form>
          ) : (
            <motion.div
              className="flex gap-2 sm:gap-3 mb-6 justify-center w-full"
              animate={shake ? { x: [0, -10, 10, -10, 10, 0] } : {}}
              transition={{ duration: 0.4 }}
            >
              {pin.map((digit, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.1 + index * 0.05 }}
                >
                  <input
                    ref={(element) => {
                      inputRefs.current[index] = element;
                    }}
                    aria-label={`PIN digit ${index + 1}`}
                    type="password"
                    inputMode="numeric"
                    maxLength={1}
                    autoComplete="off"
                    value={digit}
                    onChange={(event) =>
                      changeDigit(index, event.target.value.slice(-1))
                    }
                    onKeyDown={(event) => handleKeyDown(index, event)}
                    onPaste={(event) => pasteDigits(index, event)}
                    disabled={disabled}
                    className={`w-10 h-12 sm:w-12 sm:h-14 text-center text-xl sm:text-2xl font-mono rounded-lg border-2 bg-[var(--color-surface)] text-[var(--color-text-primary)] focus:outline-none transition-all ${isLocked ? "border-red-800 bg-red-900/10 cursor-not-allowed opacity-50" : error ? "border-red-500 bg-red-500/10" : digit ? "border-[var(--accent-color)] bg-[var(--accent-color)]/5" : "border-[var(--color-border-strong)] focus:border-[var(--accent-color)]"}`}
                  />
                </motion.div>
              ))}
            </motion.div>
          )}
          <AnimatePresence mode="wait">
            {feedback && (
              <motion.div
                key="error"
                role="alert"
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={`text-sm mb-4 px-4 py-2 rounded-lg ${isLocked ? "text-red-400 bg-red-500/10 border border-red-500/20" : "text-yellow-400 bg-yellow-500/10 border border-yellow-500/20"}`}
              >
                {feedback}
              </motion.div>
            )}
          </AnimatePresence>
          {!isLocked && remainingAttempts < 5 && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex gap-1 mb-4"
            >
              {Array.from({ length: 5 }).map((_, index) => (
                <div
                  key={index}
                  className={`w-2 h-2 rounded-full transition-colors ${index < remainingAttempts ? "bg-yellow-500" : "bg-[var(--color-surface-hover)]"}`}
                />
              ))}
            </motion.div>
          )}
          <motion.p
            className="text-[var(--color-text-muted)] text-xs mt-8 text-center max-w-xs"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
          >
            Your {passwordMode ? "password" : "PIN"} is securely hashed and
            encrypted.
            {!isLocked &&
              remainingAttempts === 5 &&
              " 5 attempts before lockout."}
          </motion.p>
          {!status?.legacy && (
            <button
              type="button"
              disabled={disabled}
              className="absolute top-full mt-4 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors disabled:opacity-50"
              onClick={() => {
                setPasswordMode((previous) => !previous);
                setPin(Array(6).fill(""));
                setPassword("");
                lastVerifiedPin.current = "";
              }}
            >
              {passwordMode ? "Use PIN instead" : "Use master password instead"}
            </button>
          )}
        </motion.div>
      )}
    </motion.div>
  );
}
