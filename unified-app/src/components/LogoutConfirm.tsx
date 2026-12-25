import { useAuth } from "../context/AuthContext";
import { ConfirmModal } from "./ConfirmModal";

/** The "are you sure?" popup shown before every log out. */
export function LogoutConfirm({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { user, logout } = useAuth();

  return (
    <ConfirmModal
      visible={visible}
      title="Leaving so soon?"
      message={
        user?.role === "student"
          ? "Log out of EduWand? You'll need your phone number and a new code to sign back in."
          : "Log out of EduWand? You'll need to sign in again on this device."
      }
      confirmLabel="Log out"
      cancelLabel="Stay"
      mascot
      onConfirm={() => {
        onClose();
        logout();
      }}
      onCancel={onClose}
    />
  );
}
