import { nativeEvents } from "@renderer/api/events";
import Snackbar from "@renderer/components/UI/feedback/Snackbar";
import {
  SnackbarType,
  useRemoveSnackbar,
  useShowNotification,
  useSnackbarNotifications,
} from "@renderer/features/system/stores/useSnackbarStore";
import React, { useEffect } from "react";
const SnackbarContainer: React.FC = () => {
  const notifications = useSnackbarNotifications();
  const removeNotification = useRemoveSnackbar();
  const showNotification = useShowNotification();
  useEffect(() => {
    const removeListener = nativeEvents.on(
      "show-notification",
      (
        _event,
        {
          message,
          type,
          duration,
        }: {
          message: string;
          type?: SnackbarType;
          duration?: number;
        },
      ) => {
        showNotification(message, type, duration);
      },
    );
    return () => {
      removeListener();
    };
  }, [showNotification]);
  return (
    <div
      className="fixed bottom-6 right-6 z-toast flex flex-col gap-3 pointer-events-none"
      role="region"
      aria-label="Notifications"
    >
      {notifications.map((notification) => (
        <div key={notification.id} className="pointer-events-auto">
          <Snackbar
            id={notification.id}
            message={notification.message}
            type={notification.type}
            duration={notification.duration}
            onClose={removeNotification}
          />
        </div>
      ))}
    </div>
  );
};
export default SnackbarContainer;
