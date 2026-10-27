import { useEffect, useRef } from "react";
import { useOfflineStatus } from "../hooks/useOfflineStatus";
import { useToast } from "../context/ToastContext";

// Says so when the connection comes back. (Going offline already has the banner, and a failed action says
// "can't reach the server" itself, so a toast for that would just repeat it.)
export function ConnectivityToasts() {
  const isOffline = useOfflineStatus();
  const toast = useToast();
  const wasOffline = useRef(false);

  useEffect(() => {
    if (wasOffline.current && !isOffline) toast.success("Back online");
    wasOffline.current = isOffline;
  }, [isOffline, toast]);

  return null;
}
