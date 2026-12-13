import { motion } from "framer-motion";
import { Bell, MapPin, UserMinus, Users } from "lucide-react";
import React from "react";
import {
  useNotificationTrayStore,
  useNotifyFriendInGame,
  useNotifyFriendOnline,
  useNotifyFriendRemoved,
  useNotifyServerLocation,
} from "../../system/stores/useNotificationTrayStore";
import { BentoCard, BentoToggle, SectionHeading } from "./SharedComponents";
export const NotificationsSettingsTab: React.FC = () => {
  const notifyFriendOnline = useNotifyFriendOnline();
  const notifyFriendInGame = useNotifyFriendInGame();
  const notifyFriendRemoved = useNotifyFriendRemoved();
  const notifyServerLocation = useNotifyServerLocation();
  const setNotifyFriendOnline = useNotificationTrayStore(
    (s) => s.setNotifyFriendOnline,
  );
  const setNotifyFriendInGame = useNotificationTrayStore(
    (s) => s.setNotifyFriendInGame,
  );
  const setNotifyFriendRemoved = useNotificationTrayStore(
    (s) => s.setNotifyFriendRemoved,
  );
  const setNotifyServerLocation = useNotificationTrayStore(
    (s) => s.setNotifyServerLocation,
  );
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
    >
      <div className="grid grid-cols-1 gap-3">
        <SectionHeading label="Friend Activity" />

        <BentoCard
          icon={<Users size={16} />}
          title="Friend Online"
          description="Alert when a friend comes online."
          action={
            <BentoToggle
              checked={notifyFriendOnline}
              onChange={() => setNotifyFriendOnline(!notifyFriendOnline)}
              ariaLabel="Friend Online"
              label={notifyFriendOnline ? "On" : "Off"}
            />
          }
        />

        <BentoCard
          icon={<Bell size={16} />}
          title="Friend Starts Playing"
          description="Alert when a friend joins a game."
          action={
            <BentoToggle
              checked={notifyFriendInGame}
              onChange={() => setNotifyFriendInGame(!notifyFriendInGame)}
              ariaLabel="Friend Starts Playing"
              label={notifyFriendInGame ? "On" : "Off"}
            />
          }
        />

        <BentoCard
          icon={<UserMinus size={16} />}
          title="Friend Removed You"
          description="Alert when a friend removes you."
          action={
            <BentoToggle
              checked={notifyFriendRemoved}
              onChange={() => setNotifyFriendRemoved(!notifyFriendRemoved)}
              ariaLabel="Friend Removed You"
              label={notifyFriendRemoved ? "On" : "Off"}
            />
          }
        />

        <SectionHeading label="Sessions" />

        <BentoCard
          icon={<MapPin size={16} />}
          title="Server Location"
          description="Show the server location when you join a game."
          action={
            <BentoToggle
              checked={notifyServerLocation}
              onChange={() => setNotifyServerLocation(!notifyServerLocation)}
              ariaLabel="Server Location"
              label={notifyServerLocation ? "On" : "Off"}
            />
          }
        />
      </div>
    </motion.div>
  );
};
