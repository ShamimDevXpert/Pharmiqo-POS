"use client";

import { useEffect } from "react";

/** Opens the print dialog once the receipt and its fonts have loaded (D75). */
export function ReceiptAutoPrint() {
  useEffect(() => {
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (!cancelled) window.print();
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
