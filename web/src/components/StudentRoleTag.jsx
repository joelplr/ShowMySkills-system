"use client";

import {
  Award,
  Code2,
  Crown,
  GraduationCap,
  Megaphone,
  ShieldCheck,
  Wrench,
} from "lucide-react";

/**
 * Supported student community tags:
 * - Student: Default student status (hidden in UI).
 * - Contributor, Promoter, Ambassador, Maintainer, Admin: Visible community badges.
 */
export const STUDENT_ROLE_TAGS = {
  Student: {
    label: "Student",
    icon: GraduationCap,
    bg: "bg-slate-100",
    text: "text-slate-700",
    border: "border-slate-200",
    dot: "bg-slate-500",
    ring: "ring-slate-500/20",
    desc: "Standard verified student member",
  },
  Contributor: {
    label: "Contributor",
    icon: Code2,
    bg: "bg-[#ECFDF5]",
    text: "text-[#047857]",
    border: "border-[#A7F3D0]",
    iconColor: "text-[#047857]",
    dot: "bg-[#047857]",
    ring: "ring-[#047857]/20",
    desc: "Active open-source & platform contributor",
  },
  Promoter: {
    label: "Promoter",
    icon: Megaphone,
    bg: "bg-[#EFF6FF]",
    text: "text-[#1D4ED8]",
    border: "border-[#BFDBFE]",
    iconColor: "text-[#1D4ED8]",
    dot: "bg-[#1D4ED8]",
    ring: "ring-[#1D4ED8]/20",
    desc: "Community growth & event promoter",
  },
  Ambassador: {
    label: "Ambassador",
    icon: Crown,
    bg: "bg-[#FFFBEB]",
    text: "text-[#92400E]",
    border: "border-[#FDE68A]",
    iconColor: "text-[#92400E]",
    dot: "bg-[#92400E]",
    ring: "ring-[#92400E]/20",
    desc: "Campus community & outreach lead",
  },
  Maintainer: {
    label: "Maintainer",
    icon: Wrench,
    bg: "bg-[#FAF5FF]",
    text: "text-[#6B21A8]",
    border: "border-[#E9D5FF]",
    iconColor: "text-[#6B21A8]",
    dot: "bg-[#6B21A8]",
    ring: "ring-[#6B21A8]/20",
    desc: "Project & community maintainer",
  },
  Admin: {
    label: "Admin",
    icon: ShieldCheck,
    bg: "bg-[#FEF2F2]",
    text: "text-[#B91C1C]",
    border: "border-[#FECACA]",
    iconColor: "text-[#B91C1C]",
    dot: "bg-[#B91C1C]",
    ring: "ring-[#B91C1C]/20",
    desc: "Community administrator",
  },
};

const CANONICAL_TAG_MAP = {
  student: "Student",
  contributor: "Contributor",
  promoter: "Promoter",
  ambassador: "Ambassador",
  maintainer: "Maintainer",
  admin: "Admin",
};

/**
 * Normalizes stored or legacy community tags to the canonical set.
 */
export function resolveStudentRoleTag(tag) {
  const normalized = String(tag || "").trim().toLowerCase();
  return CANONICAL_TAG_MAP[normalized] || "Student";
}

export default function StudentRoleTag({
  tag,
  size = "sm",
  showIcon = true,
  className = "",
}) {
  if (!tag) return null;

  const resolved = resolveStudentRoleTag(tag);
  if (resolved === "Student") return null;

  const config = STUDENT_ROLE_TAGS[resolved];

  const Icon = config.icon;

  const sizeClasses = {
    xs: "px-1.5 py-0.2 text-[9px] gap-1",
    sm: "px-2 py-0.5 text-[10px] gap-1",
    md: "px-2.5 py-1 text-xs gap-1.5",
    lg: "px-3 py-1.5 text-sm gap-2",
  };

  const iconSizes = {
    xs: "w-2.5 h-2.5",
    sm: "w-3 h-3",
    md: "w-3.5 h-3.5",
    lg: "w-4 h-4",
  };

  return (
    <span
      title={`Community Honor: ${config.label} — ${config.desc}`}
      className={`inline-flex items-center font-bold tracking-tight rounded-full border shadow-2xs transition-all ${
        config.bg
      } ${config.text} ${config.border} ${sizeClasses[size] || sizeClasses.sm} ${className}`}
    >
      {showIcon && <Icon className={`${iconSizes[size] || iconSizes.sm} ${config.iconColor || ""} shrink-0`} />}
      <span>{config.label}</span>
    </span>
  );
}
