"use client";

import { createPortal } from "react-dom";
import { useTheme } from "next-themes";
import { Toaster as Sonner } from "sonner";
import type { ToasterProps } from "sonner";

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  // #root は position: fixed で、中の重なり順がその中に閉じ込められる。#root の中に置くと、body の直下に出る
  // ダイアログの裏にメッセージが隠れるため、body の直下に描画する（Spec#161）
  return createPortal(
    <Sonner
      position="bottom-left"
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          // ダイアログを開いているあいだ、body はクリックを受けない設定になる。引き継ぐと、メッセージを押したときに
          // 裏にあるものを押したことになるため、メッセージ自身が受ける
          pointerEvents: "auto",
        } as React.CSSProperties
      }
      {...props}
    />,
    document.body,
  );
};

export { Toaster };
