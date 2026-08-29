"use client";

import { useState } from "react";
import { disconnectGoogle } from "@/actions/settings";
import { Button } from "@/components/ui/button";

/**
 * Two-step confirm — this revokes the Google grant and signs you out, so a
 * single stray tap shouldn't do it.
 */
export function DisconnectButton() {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
        Disconnect Google
      </Button>
    );
  }

  return (
    <form action={disconnectGoogle} className="flex items-center gap-2">
      <Button type="submit" variant="destructive" size="sm">
        Yes, disconnect
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
      <span className="text-xs text-muted-foreground">Revokes access and signs you out.</span>
    </form>
  );
}
