export { default } from "./InstallTab";
export interface NativeInstallation {
  path: string;
  version: string;
  binaryType: string;
  exePath: string;
  managed?: boolean;
}
