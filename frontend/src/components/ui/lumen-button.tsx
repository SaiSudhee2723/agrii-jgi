"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";

const VERT_SHADER = `#version 300 es
precision highp float;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`.trimStart();

const FRAG_SHADER = `#version 300 es
precision highp float;

out vec4 outColor;

uniform vec2 uRes;
uniform float uDpr;
uniform float uTime;
uniform vec2 uMouse;
uniform float uHover;
uniform float uPress;
uniform float uLoading;
uniform float uSuccess;
uniform float uDisabled;
uniform vec3 uClick;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

const mat2 mRot = mat2(1.6, 1.2, -1.2, 1.6);

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = mRot * p;
    a *= 0.5;
  }
  return v;
}

vec3 ramp(float t) {
  t = fract(t);
  float x = t * 5.0;
  float idx = floor(x);
  float f = fract(x);
  vec3 c0 = vec3(0.204, 0.827, 0.600);
  vec3 c1 = vec3(0.376, 0.647, 0.980);
  vec3 c2 = vec3(0.545, 0.361, 0.965);
  vec3 c3 = vec3(0.925, 0.282, 0.600);
  vec3 c4 = vec3(0.984, 0.749, 0.141);
  if (idx < 1.0) return mix(c0, c1, f);
  if (idx < 2.0) return mix(c1, c2, f);
  if (idx < 3.0) return mix(c2, c3, f);
  if (idx < 4.0) return mix(c3, c4, f);
  return mix(c4, c0, f);
}

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec2 p = px - uRes * 0.5;
  float H = uRes.y;

  float d = sdRoundBox(p, uRes * 0.5, H * 0.5);
  float edge = -d;
  float cover = clamp(edge + 0.5, 0.0, 1.0);
  if (cover <= 0.0) {
    discard;
  }

  vec2 uv = p / H;

  vec3 base = mix(vec3(0.059, 0.059, 0.071), vec3(0.114, 0.114, 0.133), smoothstep(-0.5, 0.5, p.y / H));
  base *= (1.0 - 0.10 * uPress);
  vec3 col = base;

  float age = uClick.z;
  float ring = 0.0;
  vec2 wuv = uv;
  if (age >= 0.0) {
    float R = age * H * 2.6;
    float w = H * 0.22;
    float dist = length(px - uClick.xy);
    ring = exp(-pow((dist - R) / w, 2.0)) * exp(-age * 2.4);
    vec2 dir = (dist > 0.001) ? (px - uClick.xy) / dist : vec2(0.0);
    wuv += dir * ring * 0.10;
  }

  vec2 q = vec2(
    fbm(wuv + vec2(0.0, 0.0) + 0.05 * uTime),
    fbm(wuv + vec2(5.2, 1.3) + 0.06 * uTime)
  );
  vec2 r = vec2(
    fbm(wuv + 4.0 * q + vec2(1.7, 9.2) + 0.07 * uTime),
    fbm(wuv + 4.0 * q + vec2(8.3, 2.8) + 0.04 * uTime)
  );
  float f = fbm(wuv + 4.0 * r + 0.08 * uTime);

  float hue = f * 1.15 + r.x * 0.6 + uTime * 0.03;
  if (uSuccess > 0.0001) {
    hue = mix(hue, floor(hue) + 0.06 * f, uSuccess);
  }
  vec3 iri = ramp(hue);

  float rimW = H * mix(0.34, 0.56, uHover) * (1.0 - 0.22 * uPress) * (1.0 + 0.25 * uSuccess);
  float rim = pow(1.0 - smoothstep(0.0, rimW, edge), 1.7);
  float bias = mix(0.55, 1.0, smoothstep(0.45, -0.55, p.y / H));
  float breathe = 0.5 + 0.5 * sin(uTime * 1.5708);
  float k = rim * bias * (0.55 + 0.45 * smoothstep(0.25, 0.75, f)) * mix(0.62, 1.0, uHover) * (0.92 + 0.08 * breathe);
  col += iri * k * 0.95;
  col += iri * 0.035 * smoothstep(0.2, 0.8, f) * (0.4 + 0.6 * uHover);

  float line = 1.0 - smoothstep(0.0, 1.25 * uDpr, abs(edge - 0.75 * uDpr));
  float angle = atan(p.y, p.x) / 6.2831853 + uTime * 0.05;
  vec3 lineColor = mix(vec3(1.0), ramp(angle), 0.65);
  float lineAlpha = mix(0.22, 0.85, uHover) + 0.25 * uSuccess;
  col += lineColor * line * lineAlpha;
  col += vec3(1.0) * (line * smoothstep(0.0, 0.6, p.y / H) * 0.18);

  vec2 m = uMouse - px;
  float sp = exp(-dot(m, m) / pow(H * 0.9, 2.0)) * uHover;
  col += mix(vec3(1.0), iri, 0.5) * sp * 0.10;

  vec2 grad = vec2(dFdx(f), dFdy(f));
  vec3 n = normalize(vec3(-grad * 40.0, 1.0));
  vec3 L = normalize(vec3((uMouse - px) / H, 0.6));
  vec3 H_vec = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H_vec), 0.0), 48.0);
  col += spec * 0.22 * (0.25 + 0.75 * uHover) * (0.4 + 0.6 * rim);

  if (age >= 0.0) {
    col += iri * ring * 0.35;
    float flash = exp(-pow((age - 0.42) / 0.22, 2.0));
    col += iri * rim * flash * 0.9;
  }

  if (uLoading > 0.001) {
    float comet = pow(0.5 + 0.5 * cos(atan(p.y, p.x) - uTime * 2.4), 10.0) * uLoading;
    col += ramp(hue + 0.15) * comet * rim * 1.1;
  }

  col = 1.0 - exp(-col * 1.6);
  col += (hash21(px + fract(uTime) * 91.0) - 0.5) / 255.0;

  if (uDisabled > 0.001) {
    float gray = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(gray), uDisabled * 0.8) * mix(1.0, 0.6, uDisabled);
  }

  outColor = vec4(col * cover, cover);
}
`.trimStart();

export interface ShaderButtonProps {
  children?: React.ReactNode;
  status?: "idle" | "loading" | "success";
  labels?: {
    loading?: string;
    success?: string;
  };
  size?: "lg" | "md";
  disabled?: boolean;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  magnetic?: boolean;
  className?: string;
}

export function ShaderButton({
  children = "Continue",
  status = "idle",
  labels,
  size = "lg",
  disabled = false,
  onClick,
  magnetic = true,
  className = "",
}: ShaderButtonProps) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [noGl, setNoGl] = useState(false);

  const idleLabel = typeof children === "string" ? children : "Continue";
  const loadingLabel = labels?.loading ?? "Working…";
  const successLabel = labels?.success ?? "Done";

  const statusRef = useRef(status);
  statusRef.current = status;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const magneticRef = useRef(magnetic);
  magneticRef.current = magnetic;

  const animRef = useRef({
    time: 0,
    hover: 0,
    hoverTarget: 0,
    press: 0,
    pressTarget: 0,
    loading: status === "loading" ? 1 : 0,
    loadingTarget: status === "loading" ? 1 : 0,
    success: status === "success" ? 1 : 0,
    successTarget: status === "success" ? 1 : 0,
    disabledVal: disabled ? 1 : 0,
    disabledTarget: disabled ? 1 : 0,
    mouseX: 100,
    mouseY: 28,
    targetMouseX: 100,
    targetMouseY: 28,
    clickX: 0,
    clickY: 0,
    clickAge: -1.0,
    tx: 0,
    ty: 0,
    targetTx: 0,
    targetTy: 0,
    scaleX: 1,
    scaleV: 0,
    scaleTarget: 1,
    width: 200,
    height: 56,
    dpr: 1,
    isHovered: false,
    isVisible: true,
  });

  const glRef = useRef<{
    gl: WebGL2RenderingContext | null;
    program: WebGLProgram | null;
    uniforms: Record<string, WebGLUniformLocation | null>;
  }>({
    gl: null,
    program: null,
    uniforms: {},
  });

  useEffect(() => {
    if (status === "loading") {
      animRef.current.loadingTarget = 1.0;
      animRef.current.successTarget = 0.0;
    } else if (status === "success") {
      animRef.current.loadingTarget = 0.0;
      animRef.current.successTarget = 1.0;
      animRef.current.clickX = animRef.current.width * 0.5;
      animRef.current.clickY = animRef.current.height * 0.5;
      animRef.current.clickAge = 0.0;
    } else {
      animRef.current.loadingTarget = 0.0;
      animRef.current.successTarget = 0.0;
    }
    animRef.current.disabledTarget = disabled ? 1.0 : 0.0;
  }, [status, disabled]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const btn = btnRef.current;
    if (!canvas || !btn) return;

    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        powerPreference: "low-power",
      });
    } catch {
      gl = null;
    }

    if (!gl) {
      setNoGl(true);
      return;
    }

    function createShader(glCtx: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
      const shader = glCtx.createShader(type);
      if (!shader) return null;
      glCtx.shaderSource(shader, src);
      glCtx.compileShader(shader);
      if (!glCtx.getShaderParameter(shader, glCtx.COMPILE_STATUS)) {
        glCtx.deleteShader(shader);
        return null;
      }
      return shader;
    }

    function buildProgram(glCtx: WebGL2RenderingContext): boolean {
      const vs = createShader(glCtx, glCtx.VERTEX_SHADER, VERT_SHADER);
      const fs = createShader(glCtx, glCtx.FRAGMENT_SHADER, FRAG_SHADER);
      if (!vs || !fs) return false;

      const program = glCtx.createProgram();
      if (!program) return false;
      glCtx.attachShader(program, vs);
      glCtx.attachShader(program, fs);
      glCtx.linkProgram(program);
      if (!glCtx.getProgramParameter(program, glCtx.LINK_STATUS)) {
        glCtx.deleteProgram(program);
        return false;
      }
      glCtx.deleteShader(vs);
      glCtx.deleteShader(fs);

      glRef.current.program = program;
      glRef.current.gl = glCtx;
      const uniforms: Record<string, WebGLUniformLocation | null> = {};
      for (const name of ["uRes", "uDpr", "uTime", "uMouse", "uHover", "uPress", "uLoading", "uSuccess", "uDisabled", "uClick"]) {
        uniforms[name] = glCtx.getUniformLocation(program, name);
      }
      glRef.current.uniforms = uniforms;
      return true;
    }

    if (!buildProgram(gl)) {
      setNoGl(true);
      return;
    }

    const updateSize = () => {
      const rect = btn.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      animRef.current.width = w;
      animRef.current.height = h;
      animRef.current.dpr = dpr;
      glRef.current.gl?.viewport(0, 0, w, h);
    };

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(btn);
    const intersectionObserver = new IntersectionObserver(([entry]) => {
      animRef.current.isVisible = entry.isIntersecting;
    });
    intersectionObserver.observe(btn);

    let rafId = 0;
    let lastTime = performance.now();
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const smooth = (v: number, target: number, tau: number, dt: number) =>
      v + (target - v) * (1.0 - Math.exp(-dt / tau));

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden || !animRef.current.isVisible) {
        lastTime = now;
        return;
      }
      const dt = Math.min((now - lastTime) / 1000.0, 0.05);
      lastTime = now;
      const anim = animRef.current;

      anim.hover = smooth(anim.hover, anim.hoverTarget, 0.18, dt);
      anim.press = smooth(anim.press, anim.pressTarget, anim.pressTarget > anim.press ? 0.06 : 0.22, dt);
      anim.loading = smooth(anim.loading, anim.loadingTarget, 0.25, dt);
      anim.success = smooth(anim.success, anim.successTarget, anim.successTarget > anim.success ? 0.22 : 0.7, dt);
      anim.disabledVal = smooth(anim.disabledVal, anim.disabledTarget, 0.2, dt);
      anim.mouseX = smooth(anim.mouseX, anim.targetMouseX, anim.isHovered ? 0.08 : 0.6, dt);
      anim.mouseY = smooth(anim.mouseY, anim.targetMouseY, anim.isHovered ? 0.08 : 0.6, dt);

      if (prefersReducedMotion || !magneticRef.current || disabledRef.current) {
        anim.tx = 0;
        anim.ty = 0;
      } else {
        const magTau = anim.isHovered ? 0.12 : 0.35;
        anim.tx = smooth(anim.tx, anim.targetTx, magTau, dt);
        anim.ty = smooth(anim.ty, anim.targetTy, magTau, dt);
      }

      anim.scaleV += ((anim.scaleTarget - anim.scaleX) * 420 - anim.scaleV * 16) * dt;
      anim.scaleX = Math.min(anim.scaleX + anim.scaleV * dt, 1.02);
      btn.style.transform = `translate3d(${anim.tx.toFixed(2)}px, ${anim.ty.toFixed(2)}px, 0) scale(${anim.scaleX.toFixed(4)})`;

      if (anim.clickAge >= 0.0) {
        anim.clickAge += dt;
        if (anim.clickAge > 1.2) anim.clickAge = -1.0;
      }
      anim.time = prefersReducedMotion
        ? 2.3
        : anim.time + dt * (1.0 + 0.9 * anim.hover + 1.2 * anim.loading) * (disabledRef.current ? 0.3 : 1.0);

      const glCtx = glRef.current.gl;
      const program = glRef.current.program;
      if (glCtx && program) {
        glCtx.useProgram(program);
        const u = glRef.current.uniforms;
        if (u.uRes) glCtx.uniform2f(u.uRes, anim.width, anim.height);
        if (u.uDpr) glCtx.uniform1f(u.uDpr, anim.dpr);
        if (u.uTime) glCtx.uniform1f(u.uTime, anim.time);
        if (u.uMouse) glCtx.uniform2f(u.uMouse, anim.mouseX, anim.mouseY);
        if (u.uHover) glCtx.uniform1f(u.uHover, anim.hover);
        if (u.uPress) glCtx.uniform1f(u.uPress, anim.press);
        if (u.uLoading) glCtx.uniform1f(u.uLoading, anim.loading);
        if (u.uSuccess) glCtx.uniform1f(u.uSuccess, anim.success);
        if (u.uDisabled) glCtx.uniform1f(u.uDisabled, anim.disabledVal);
        if (u.uClick) glCtx.uniform3f(u.uClick, anim.clickX, anim.clickY, anim.clickAge);
        glCtx.disable(glCtx.BLEND);
        glCtx.drawArrays(glCtx.TRIANGLES, 0, 3);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      if (gl && glRef.current.program) gl.deleteProgram(glRef.current.program);
    };
  }, []);

  const handlePointerEnter = useCallback(() => {
    if (disabledRef.current) return;
    animRef.current.isHovered = true;
    animRef.current.hoverTarget = 1.0;
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabledRef.current || !btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const cssX = e.clientX - rect.left;
    const cssY = e.clientY - rect.top;
    const dpr = animRef.current.dpr;
    animRef.current.targetMouseX = cssX * dpr;
    animRef.current.targetMouseY = (rect.height - cssY) * dpr;
    if (magneticRef.current) {
      animRef.current.targetTx = Math.max(-5, Math.min(5, (cssX - rect.width * 0.5) * 0.18));
      animRef.current.targetTy = Math.max(-5, Math.min(5, (cssY - rect.height * 0.5) * 0.18));
    }
  }, []);

  const handlePointerLeave = useCallback(() => {
    animRef.current.isHovered = false;
    animRef.current.hoverTarget = 0.0;
    animRef.current.pressTarget = 0.0;
    animRef.current.scaleTarget = 1.0;
    animRef.current.targetTx = 0;
    animRef.current.targetTy = 0;
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabledRef.current || statusRef.current !== "idle" || !btnRef.current) return;
    animRef.current.pressTarget = 1.0;
    animRef.current.scaleTarget = 0.965;
    const rect = btnRef.current.getBoundingClientRect();
    const dpr = animRef.current.dpr;
    animRef.current.clickX = (e.clientX - rect.left) * dpr;
    animRef.current.clickY = (rect.height - (e.clientY - rect.top)) * dpr;
    animRef.current.clickAge = 0.0;
  }, []);

  const handlePointerUp = useCallback(() => {
    animRef.current.pressTarget = 0.0;
    animRef.current.scaleTarget = 1.0;
  }, []);

  return (
    <button
      ref={btnRef}
      type="button"
      disabled={disabled}
      onClick={onClick}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className={`relative inline-flex items-center justify-center rounded-full overflow-hidden border-0 cursor-pointer select-none font-semibold text-white ${
        size === "lg" ? "h-12 px-7 text-sm" : "h-10 px-5 text-xs"
      } ${noGl ? "bg-zinc-900 border border-white/15" : "bg-transparent"} ${className}`}
    >
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" />
      <span className="relative z-10 inline-flex items-center gap-2">
        {status === "loading" ? loadingLabel : status === "success" ? successLabel : idleLabel}
      </span>
    </button>
  );
}

export default ShaderButton;

