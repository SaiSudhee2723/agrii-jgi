"use client";

import React from "react";
import { motion, type HTMLMotionProps } from "motion/react";

export interface ShinyButtonProps extends HTMLMotionProps<"button"> {
  children: React.ReactNode;
  className?: string;
}

export function ShinyButton({ children, className = "", ...props }: ShinyButtonProps) {
  return (
    <motion.button
      initial={{ ["--x" as any]: "100%", scale: 1 }}
      animate={{ ["--x" as any]: "-100%" }}
      whileTap={{ scale: 0.96 }}
      transition={{
        repeat: Infinity,
        repeatType: "loop",
        repeatDelay: 1,
        type: "spring",
        stiffness: 20,
        damping: 15,
        mass: 2,
        scale: {
          type: "spring",
          stiffness: 200,
          damping: 5,
          mass: 0.5,
        },
      }}
      className={`relative rounded-full px-6 py-3 font-medium backdrop-blur-xl transition-shadow duration-300 ease-in-out hover:shadow bg-[radial-gradient(circle_at_50%_0%,rgba(56,189,248,0.18)_0%,transparent_60%)] hover:shadow-[0_0_24px_rgba(56,189,248,0.28)] ${className}`}
      {...props}
    >
      <span
        className="relative block size-full text-sm tracking-wide text-white/95 font-semibold"
        style={{
          maskImage:
            "linear-gradient(-75deg, #ffffff calc(var(--x) + 20%), transparent calc(var(--x) + 30%), #ffffff calc(var(--x) + 100%))",
          WebkitMaskImage:
            "linear-gradient(-75deg, #ffffff calc(var(--x) + 20%), transparent calc(var(--x) + 30%), #ffffff calc(var(--x) + 100%))",
        }}
      >
        {children}
      </span>
      <span
        style={{
          mask: "linear-gradient(rgb(0,0,0), rgb(0,0,0)) content-box, linear-gradient(rgb(0,0,0), rgb(0,0,0))",
          maskComposite: "exclude",
          WebkitMaskComposite: "xor",
        }}
        className="absolute inset-0 z-10 block rounded-[inherit] bg-[linear-gradient(-75deg,rgba(255,255,255,0.14)_calc(var(--x)+20%),rgba(56,189,248,0.85)_calc(var(--x)+25%),rgba(255,255,255,0.14)_calc(var(--x)+100%))] p-[1.5px] pointer-events-none"
      />
    </motion.button>
  );
}

export default ShinyButton;

