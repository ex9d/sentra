import React from "react";
interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}
const Skeleton: React.FC<SkeletonProps> = ({ className, ...props }) => {
  return <div className={`skeleton ${className ?? ""}`} {...props} />;
};
export default Skeleton;
