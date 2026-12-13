import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/UI/dialogs/Dialog";
import { AlertTriangle } from "lucide-react";
import React from "react";
interface ConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDangerous?: boolean;
}
export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = "Confirm",
  cancelText = "Cancel",
  isDangerous = false,
}) => {
  return (
    <Dialog isOpen={isOpen} onClose={onClose}>
      <DialogContent aria-label={title}>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[var(--color-surface)] rounded-lg">
              <AlertTriangle
                className="text-[var(--color-text-secondary)]"
                size={20}
              />
            </div>
            <DialogTitle className="pl-0">{title}</DialogTitle>
          </div>
          <DialogClose />
        </DialogHeader>

        <DialogBody>
          <p className="text-[var(--color-text-secondary)] text-base leading-relaxed">
            {message}
          </p>

          <DialogFooter>
            <Button
              variant="secondary"
              onClick={onClose}
              className="flex-1 h-auto py-3 text-[var(--color-text-secondary)]"
            >
              {cancelText}
            </Button>
            <Button
              variant={isDangerous ? "destructive" : "default"}
              onClick={() => {
                onConfirm();
                onClose();
              }}
              className="flex-1 h-auto py-3"
            >
              {confirmText}
            </Button>
          </DialogFooter>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
};
export default ConfirmModal;
