"use client";

import { useEffect, useState } from "react";

export function StickyTradeBar() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const panel = document.getElementById("trade-panel");
    if (!panel) return;

    const update = () => {
      const rect = panel.getBoundingClientRect();
      setVisible(rect.bottom < 0);
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <div
      className="xi-sticky-trade"
      data-hidden={visible ? "false" : "true"}
      hidden={!visible}
    >
      <a href="#trade-panel" className="lime-btn">
        Buy
      </a>
      <a href="#trade-panel" className="ghost-btn">
        Sell
      </a>
    </div>
  );
}
