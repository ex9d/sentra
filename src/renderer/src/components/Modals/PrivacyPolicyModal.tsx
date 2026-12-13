import React from "react";
import privacyPolicy from "../../../../../PRIVACY.md?raw";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogBody,
} from "../UI/dialogs/Dialog";
interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}
const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
}) => {
  return (
    <Dialog isOpen={isOpen} onClose={onClose}>
      <DialogContent
        aria-label="Privacy Policy"
        className="max-w-2xl max-h-[80vh] flex flex-col"
      >
        <DialogHeader>
          <DialogTitle>Privacy Policy</DialogTitle>
          <DialogClose aria-label="Close privacy policy" />
        </DialogHeader>
        <DialogBody
          role="region"
          aria-label="Privacy policy content"
          tabIndex={0}
          className="overflow-y-auto pr-2"
        >
          <div className="space-y-6 text-[var(--color-text-secondary)]">
            {privacyPolicy.split(/\n(?=## )/).map((section, sectionIndex) => {
              const [heading, ...lines] = section.trim().split("\n");
              const paragraphs = lines.join("\n").trim().split(/\n\n+/);
              return (
                <section key={heading} className="space-y-3">
                  {sectionIndex > 0 && (
                    <h3 className="text-[var(--color-text-primary)] font-semibold text-lg">
                      {heading.replace(/^#+ /, "")}
                    </h3>
                  )}
                  {paragraphs.map((paragraph) =>
                    paragraph.startsWith("- ") ? (
                      <ul
                        key={paragraph}
                        className="list-disc pl-5 space-y-2 text-sm text-[var(--color-text-secondary)]"
                      >
                        {paragraph.split("\n").map((line) => (
                          <li key={line}>
                            {line.replace(/^- /, "").replaceAll("`", "")}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p key={paragraph} className="text-sm leading-relaxed">
                        {paragraph.replaceAll("`", "")}
                      </p>
                    ),
                  )}
                </section>
              );
            })}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
};
export default PrivacyPolicyModal;
