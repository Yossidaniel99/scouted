"use client";

import { useEffect, useState } from "react";

export function StickyTradeBar() {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const panel = document.getElementById("trade-panel");
    if (!panel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setHidden(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.01, rootMargin: "0px 0px -72px 0px" },
    );
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="xi-sticky-trade" data-hidden={hidden ? "true" : "false"} hidden={hidden}>
      <a href="#trade-panel" className="lime-btn">
        Buy
      </a>
      <a href="#trade-panel" className="ghost-btn">
        Sell
      </a>
    </div>
  );
}
