import React from "react";
import { AccountStatus } from "../../../types";
import {
  getStatusBorderColor,
  getStatusColor,
  isActiveStatus,
} from "../../../utils/statusUtils";
import { Badge } from "./Badge";
interface StatusBadgeProps {
  status: AccountStatus;
}
const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => {
  const isLive = isActiveStatus(status);
  return (
    <Badge variant={status as any}>
      <span
        className={`w-1.5 h-1.5 rounded-full border border-solid ${getStatusBorderColor(status)} ${getStatusColor(status)} ${isLive ? "animate-pulse" : ""}`}
      />
      {status}
    </Badge>
  );
};
export default StatusBadge;
